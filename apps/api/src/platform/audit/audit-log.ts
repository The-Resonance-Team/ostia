import type { Queryable, SqlDatabase } from '../database';
import type { AuditActor } from '../identity/principal';
import { redactAuditMetadata } from './redact';

/** One audit event, addressed to one Workspace and one stable event key. */
export type AuditEventInput = {
  readonly workspaceId: string;
  /**
   * Idempotency key of the event, globally unique (include the Workspace).
   * A retried transition reuses it, so the audit trail records the
   * transition once.
   */
  readonly eventKey: string;
  readonly actor: AuditActor;
  readonly action: string;
  readonly subject?: string;
  readonly metadata?: Record<string, unknown>;
};

/** What the outbox delivers: the audit event plus its identity. */
export type AuditEventRecord = {
  readonly workspaceId: string;
  readonly eventKey: string;
  readonly actor: AuditActor;
  readonly action: string;
  readonly subject: string | null;
  readonly metadata: Record<string, unknown>;
};

/**
 * The audit pipeline's append step.
 *
 * The audit row and its outbox row are written in the caller's transaction, so
 * a state change and its audit record commit together or not at all. Metadata
 * passes the redaction boundary first; the event key makes a retry a no-op.
 */
export class AuditLog {
  constructor(private readonly db: SqlDatabase) {}

  /** Records an event in its own Workspace transaction. */
  async record(event: AuditEventInput): Promise<{ recorded: boolean }> {
    return await this.db.withWorkspace(event.workspaceId, (db) => this.append(db, event));
  }

  /** Records an event inside an existing Workspace transaction. */
  async append(db: Queryable, event: AuditEventInput): Promise<{ recorded: boolean }> {
    const metadata = redactAuditMetadata(event.metadata ?? {});
    const rows = await db.query<{ id: string }>(
      `INSERT INTO audit_events
         (workspace_id, actor_kind, actor_id, action, subject, metadata, event_key)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id`,
      [
        event.workspaceId,
        event.actor.kind,
        event.actor.id,
        event.action,
        event.subject ?? null,
        metadata,
        event.eventKey,
      ],
    );
    if (!rows[0]) return { recorded: false };
    const record: AuditEventRecord = {
      workspaceId: event.workspaceId,
      eventKey: event.eventKey,
      actor: event.actor,
      action: event.action,
      subject: event.subject ?? null,
      metadata,
    };
    await db.query(
      `INSERT INTO audit_outbox (workspace_id, event_key, payload)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (workspace_id, event_key) DO NOTHING`,
      [event.workspaceId, event.eventKey, record],
    );
    return { recorded: true };
  }
}
