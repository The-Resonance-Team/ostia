import { asJson, asNumber } from '../database-values';
import type { SqlDatabase } from '../database';
import type { AuditEventRecord } from './audit-log';

/** One outbox row a dispatcher has leased. */
export type AuditDelivery = {
  readonly id: number;
  readonly workspaceId: string;
  readonly eventKey: string;
  readonly payload: AuditEventRecord;
  readonly attempts: number;
};

/** Downstream consumer of audit events; it must deduplicate by eventKey. */
export type AuditSink = {
  readonly name: string;
  deliver(event: AuditDelivery): Promise<void>;
};

export type DispatchOptions = {
  readonly worker: string;
  readonly leaseSeconds?: number;
  readonly limit?: number;
  readonly retryDelaySeconds?: number;
};

export type DispatchReport = { readonly delivered: number; readonly failed: number };

type OutboxRow = {
  id: string | number;
  workspace_id: string;
  event_key: string;
  payload: unknown;
  attempts: number;
};

const COLUMNS = 'id, workspace_id, event_key, payload, attempts';

/**
 * The audit pipeline's delivery step: at-least-once delivery from the outbox.
 *
 * Rows are leased per Workspace (the outbox is tenant-scoped), delivered
 * outside the lease transaction, then marked delivered or released with
 * backoff. A duplicate delivery is expected after a crash; the sink
 * deduplicates by eventKey, which is also the audit row's identity.
 */
export class AuditOutbox {
  constructor(private readonly db: SqlDatabase) {}

  async dispatch(sink: AuditSink, options: DispatchOptions): Promise<DispatchReport> {
    const leaseSeconds = options.leaseSeconds ?? 30;
    const limit = options.limit ?? 20;
    const retryDelaySeconds = options.retryDelaySeconds ?? 5;
    const workspaces = await this.db.query<{ id: string }>('SELECT id FROM workspaces ORDER BY id');
    let delivered = 0;
    let failed = 0;
    for (const { id: workspaceId } of workspaces) {
      const claimed = await this.db.withWorkspace(workspaceId, async (db) => {
        const rows = await db.query<OutboxRow>(
          `UPDATE audit_outbox
              SET claimed_by = $1,
                  claimed_until = now() + make_interval(secs => $2),
                  attempts = attempts + 1
            WHERE workspace_id = $4
              AND id IN (
                SELECT id FROM audit_outbox
                 WHERE workspace_id = $4
                   AND delivered_at IS NULL
                   AND available_at <= now()
                   AND (claimed_until IS NULL OR claimed_until < now())
                 ORDER BY available_at, id
                 LIMIT $3
                 FOR UPDATE SKIP LOCKED
              )
            RETURNING ${COLUMNS}`,
          [options.worker, leaseSeconds, limit, workspaceId],
        );
        return rows.map((row): AuditDelivery => ({
          id: asNumber(row.id),
          workspaceId: row.workspace_id,
          eventKey: row.event_key,
          payload: asJson<AuditEventRecord>(row.payload),
          attempts: row.attempts,
        }));
      });
      for (const event of claimed) {
        try {
          await sink.deliver(event);
          await this.db.withWorkspace(workspaceId, (db) =>
            db.query(
              `UPDATE audit_outbox
                  SET delivered_at = now(), claimed_by = NULL, claimed_until = NULL
                WHERE id = $1 AND workspace_id = $3
                  AND claimed_by = $2 AND delivered_at IS NULL`,
              [event.id, options.worker, workspaceId],
            ),
          );
          delivered++;
        } catch (error) {
          failed++;
          const message = error instanceof Error ? error.message : String(error);
          await this.db.withWorkspace(workspaceId, (db) =>
            db.query(
              `UPDATE audit_outbox
                  SET claimed_by = NULL,
                      claimed_until = NULL,
                      last_error = $3,
                      available_at = now() + make_interval(secs => $4)
                WHERE id = $1 AND workspace_id = $5
                  AND claimed_by = $2 AND delivered_at IS NULL`,
              [event.id, options.worker, message.slice(0, 500), retryDelaySeconds, workspaceId],
            ),
          );
        }
      }
    }
    return { delivered, failed };
  }
}
