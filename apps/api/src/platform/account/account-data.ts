import { createHash, randomUUID } from 'node:crypto';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asIsoOrNull, asJson, asNumber } from '../database-values';
import { AuditLog } from '../audit/audit-log';
import type { AuditActor } from '../identity/principal';

/**
 * Account data: the export an owner can take away and the deletion lifecycle
 * with its retention window.
 *
 * An export is generated once inside one Workspace transaction and stored as
 * a JSON document with a TTL. It never contains a secret value: Credential
 * rows appear as their address and key version, and bearer tokens appear as
 * their metadata, never their hash or plaintext.
 *
 * A deletion request marks the Workspace immediately (host routing and sign-in
 * stop) but keeps its data until purge_after, so the owner can still export or
 * cancel. Purging is the hard DELETE of the Workspace row; every tenant table
 * references it ON DELETE CASCADE.
 */
export type AccountDataConfig = {
  /** How long a generated export can be downloaded. */
  readonly exportTtlSeconds: number;
  /** The grace window between a deletion request and the purge. */
  readonly deletionRetentionDays: number;
  /** How long audit rows are kept in normal operation (documented, not enforced here). */
  readonly auditRetentionDays: number;
  /** Cap on the audit and ledger rows one export includes. */
  readonly exportRowLimit: number;
};

export const DEFAULT_EXPORT_TTL_SECONDS = 3600;
export const DEFAULT_DELETION_RETENTION_DAYS = 30;
export const DEFAULT_AUDIT_RETENTION_DAYS = 365;
export const DEFAULT_EXPORT_ROW_LIMIT = 10_000;

export function accountDataConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): AccountDataConfig {
  return {
    exportTtlSeconds: positiveInt(env.OSTIA_EXPORT_TTL_SECONDS, DEFAULT_EXPORT_TTL_SECONDS),
    deletionRetentionDays: positiveInt(
      env.OSTIA_DELETION_RETENTION_DAYS,
      DEFAULT_DELETION_RETENTION_DAYS,
    ),
    auditRetentionDays: positiveInt(env.OSTIA_AUDIT_RETENTION_DAYS, DEFAULT_AUDIT_RETENTION_DAYS),
    exportRowLimit: positiveInt(env.OSTIA_EXPORT_ROW_LIMIT, DEFAULT_EXPORT_ROW_LIMIT),
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export type ExportSummary = {
  readonly id: string;
  readonly workspaceId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly bytes: number;
  readonly checksum: string;
};

export type ExportDocument = ExportSummary & {
  readonly formatVersion: 1;
  readonly document: Record<string, unknown>;
};

export type DeletionState = {
  readonly workspaceId: string;
  readonly requestedAt: string;
  readonly purgeAfter: string;
  readonly cancelledAt: string | null;
  readonly completedAt: string | null;
  readonly reason: string | null;
  /** True while the Workspace is marked deleted but not yet purged. */
  readonly active: boolean;
};

type ExportRow = {
  id: string;
  workspace_id: string;
  document: unknown;
  bytes: number;
  checksum: string;
  created_at: unknown;
  expires_at: unknown;
};

type DeletionRow = {
  workspace_id: string;
  requested_at: unknown;
  purge_after: unknown;
  cancelled_at: unknown;
  completed_at: unknown;
  reason: string | null;
  deleted_at: unknown;
};

/** One table section of the export: explicit columns only, never SELECT *. */
async function section(
  db: Queryable,
  table: string,
  columns: string,
  where: string,
  params: unknown[],
  order = '',
  limit?: number,
): Promise<Record<string, unknown>[]> {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT ${columns} FROM ${table} WHERE ${where}${order ? ' ORDER BY ' + order : ''}${
      limit === undefined ? '' : ' LIMIT ' + limit
    }`,
    params,
  );
  return rows.map((row) => {
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      mapped[key] = value instanceof Date ? value.toISOString() : value;
    }
    return mapped;
  });
}

export class AccountData {
  constructor(
    private readonly db: SqlDatabase,
    private readonly audit: AuditLog,
    private readonly config: AccountDataConfig,
  ) {}

  get retention(): AccountDataConfig {
    return this.config;
  }

  /**
   * Builds and stores one export in a single Workspace transaction.
   *
   * Repeated calls create separate documents on purpose: an export is an
   * artifact with a TTL, not a mutable state.
   */
  async createExport(input: {
    workspaceId: string;
    requestedBy: string;
    actor: AuditActor;
    now?: number;
  }): Promise<ExportSummary> {
    const now = input.now ?? Date.now();
    const expiresAt = new Date(now + this.config.exportTtlSeconds * 1000).toISOString();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const document = await this.buildDocument(db, input.workspaceId, now);
      const serialized = JSON.stringify(document);
      const bytes = Buffer.byteLength(serialized, 'utf8');
      const checksum = createHash('sha256').update(serialized).digest('hex');
      const id = randomUUID();
      const rows = await db.query<ExportRow>(
        `INSERT INTO workspace_exports
           (id, workspace_id, requested_by, document, bytes, checksum, created_at, expires_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
         RETURNING ${EXPORT_COLUMNS}`,
        [
          id,
          input.workspaceId,
          input.requestedBy,
          document,
          bytes,
          checksum,
          new Date(now).toISOString(),
          expiresAt,
        ],
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `account.export:${input.workspaceId}:${id}`,
        actor: input.actor,
        action: 'account.export',
        subject: id,
        metadata: { bytes, checksum, expiresAt },
      });
      return exportSummary(rows[0]!);
    });
  }

  /** The exports of one Workspace, newest first; expired rows are omitted. */
  async listExports(input: { workspaceId: string; now?: number }): Promise<ExportSummary[]> {
    const now = input.now ?? Date.now();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<ExportRow>(
        `SELECT ${EXPORT_COLUMNS} FROM workspace_exports
          WHERE workspace_id = $1 AND expires_at > $2
          ORDER BY created_at DESC, id`,
        [input.workspaceId, new Date(now).toISOString()],
      );
      return rows.map(exportSummary);
    });
  }

  /** A stored export, refused after its TTL. */
  async readExport(input: {
    workspaceId: string;
    id: string;
    now?: number;
  }): Promise<ExportDocument | undefined> {
    const now = input.now ?? Date.now();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<ExportRow>(
        `SELECT ${EXPORT_COLUMNS} FROM workspace_exports WHERE id = $1 AND workspace_id = $2`,
        [input.id, input.workspaceId],
      );
      const row = rows[0];
      if (!row || Date.parse(asIso(row.expires_at)) <= now) return undefined;
      return {
        ...exportSummary(row),
        formatVersion: 1,
        document: asJson<Record<string, unknown>>(row.document),
      };
    });
  }

  /** Requests the Workspace's deletion; a cancelled request can be re-opened. */
  async requestDeletion(input: {
    workspaceId: string;
    requestedBy: string;
    actor: AuditActor;
    reason?: string;
    now?: number;
  }): Promise<DeletionState> {
    const now = input.now ?? Date.now();
    const purgeAfter = new Date(now + this.config.deletionRetentionDays * 86_400_000).toISOString();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `INSERT INTO workspace_deletions (workspace_id, requested_by, purge_after, reason)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (workspace_id) DO UPDATE
           SET requested_by = excluded.requested_by,
               requested_at = now(),
               purge_after = excluded.purge_after,
               cancelled_at = NULL,
               completed_at = NULL,
               reason = excluded.reason`,
        [input.workspaceId, input.requestedBy, purgeAfter, input.reason ?? null],
      );
      await db.query(
        `UPDATE workspaces
            SET deleted_at = coalesce(deleted_at, now()), purge_after = $2, updated_at = now()
          WHERE id = $1`,
        [input.workspaceId, purgeAfter],
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `account.deletion.requested:${input.workspaceId}:${purgeAfter}`,
        actor: input.actor,
        action: 'account.deletion.requested',
        subject: input.workspaceId,
        metadata: {
          purgeAfter,
          retentionDays: this.config.deletionRetentionDays,
          reason: input.reason ?? null,
        },
      });
      return (await this.deletionRow(db, input.workspaceId))!;
    });
  }

  /** Cancels a pending deletion and restores the Workspace host. */
  async cancelDeletion(input: {
    workspaceId: string;
    actor: AuditActor;
  }): Promise<DeletionState | undefined> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<{ workspace_id: string }>(
        `UPDATE workspace_deletions SET cancelled_at = now()
          WHERE workspace_id = $1 AND cancelled_at IS NULL AND completed_at IS NULL
          RETURNING workspace_id`,
        [input.workspaceId],
      );
      if (!rows[0]) return undefined;
      await db.query(
        'UPDATE workspaces SET deleted_at = NULL, purge_after = NULL, updated_at = now() WHERE id = $1',
        [input.workspaceId],
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `account.deletion.cancelled:${input.workspaceId}:${Date.now()}`,
        actor: input.actor,
        action: 'account.deletion.cancelled',
        subject: input.workspaceId,
      });
      return await this.deletionRow(db, input.workspaceId);
    });
  }

  async deletion(workspaceId: string): Promise<DeletionState | undefined> {
    return await this.db.withWorkspace(workspaceId, (db) => this.deletionRow(db, workspaceId));
  }

  /**
   * Purges every Workspace whose grace window ended.
   *
   * Run by an operator or a scheduled job with the migration role: it is a
   * cross-Workspace maintenance query, not a tenant request.
   */
  async purgeDue(input: { now?: number; limit?: number } = {}): Promise<string[]> {
    const now = input.now ?? Date.now();
    // workspaces is the global routing table (no RLS), so maintenance can find
    // due rows without a tenant context; each DELETE cascades every tenant table.
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM workspaces
        WHERE deleted_at IS NOT NULL AND purge_after IS NOT NULL AND purge_after <= $1
        ORDER BY purge_after
        LIMIT $2`,
      [new Date(now).toISOString(), input.limit ?? 25],
    );
    const purged: string[] = [];
    for (const { id } of rows) {
      // Delete in the tenant's own context so the forced RLS policies on the
      // cascaded tables allow the rows the FK action removes.
      const deleted = await this.db.withWorkspace(id, (tenant) =>
        tenant.query<{ id: string }>('DELETE FROM workspaces WHERE id = $1 RETURNING id', [id]),
      );
      if (deleted[0]) purged.push(id);
    }
    return purged;
  }

  private async deletionRow(
    db: Queryable,
    workspaceId: string,
  ): Promise<DeletionState | undefined> {
    const rows = await db.query<DeletionRow>(
      `SELECT d.workspace_id, d.requested_at, d.purge_after, d.cancelled_at, d.completed_at,
              d.reason, w.deleted_at
         FROM workspace_deletions d JOIN workspaces w ON w.id = d.workspace_id
        WHERE d.workspace_id = $1`,
      [workspaceId],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      workspaceId: row.workspace_id,
      requestedAt: asIso(row.requested_at),
      purgeAfter: asIso(row.purge_after),
      cancelledAt: asIsoOrNull(row.cancelled_at),
      completedAt: asIsoOrNull(row.completed_at),
      reason: row.reason,
      active: row.deleted_at !== null && row.cancelled_at === null && row.completed_at === null,
    };
  }

  private async buildDocument(
    db: Queryable,
    workspaceId: string,
    now: number,
  ): Promise<Record<string, unknown>> {
    const workspace = await section(
      db,
      'workspaces',
      'id, slug, name, created_at, updated_at, deleted_at',
      'id = $1',
      [workspaceId],
    );
    const [
      domains,
      members,
      credentials,
      gatewayKeys,
      mcpGrants,
      flowKeys,
      flowKeyOperations,
      quotaSnapshots,
      quotaCounters,
      quotaReservations,
      quotaAdmissions,
      quotaLedger,
      jobs,
      auditEvents,
      sessions,
      abuseCounters,
    ] = await Promise.all([
      section(
        db,
        'workspace_domains',
        'host, kind, created_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'workspace_memberships m JOIN users u ON u.id = m.user_id',
        'm.user_id, u.email, u.display_name, m.role, m.created_at',
        'm.workspace_id = $1',
        [workspaceId],
        'm.created_at',
      ),
      // Credential values are never exported: only the address and its version.
      section(
        db,
        'credentials',
        'provider, account, capability, field, version, key_version, created_at, updated_at',
        'workspace_id = $1',
        [workspaceId],
        'provider, account, capability, field',
      ),
      section(
        db,
        'gateway_keys',
        'id, label, scopes, created_at, revoked_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'mcp_oauth_grants',
        'id, client_id, subject, scopes, created_at, expires_at, revoked_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'flow_keys',
        'id, flow_id, version, status, issued_at, expires_at, revoked_at, rotated_to',
        'workspace_id = $1',
        [workspaceId],
        'issued_at',
      ),
      section(
        db,
        'flow_key_operations',
        'idempotency_key, operation, fingerprint, key_id, created_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'quota_snapshots',
        'scope, metric, window_key, window_spec, unit, capacity, used, observed_at, expires_at, source, revision, received_at',
        'workspace_id = $1',
        [workspaceId],
        'observed_at',
      ),
      section(
        db,
        'quota_counters',
        'scope, metric, window_key, unit, capacity, used, reserved, version, last_snapshot_at, updated_at',
        'workspace_id = $1',
        [workspaceId],
        'scope, metric, window_key',
      ),
      section(
        db,
        'quota_reservations',
        'id, attempt_id, amount, status, actual, created_at, settled_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'quota_admissions',
        'attempt_id, scope, metric, window_key, unit, requested, allowed, reason, pinned, remaining_before, remaining_after, counter_version, detail, created_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
        this.config.exportRowLimit,
      ),
      section(
        db,
        'quota_ledger',
        'attempt_id, kind, delta_used, delta_reserved, remaining, detail, created_at',
        'workspace_id = $1',
        [workspaceId],
        'id',
        this.config.exportRowLimit,
      ),
      section(
        db,
        'jobs',
        'id, kind, idempotency_key, payload, status, attempts, max_attempts, last_error, created_at, updated_at, completed_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'audit_events',
        'actor_kind, actor_id, action, subject, metadata, created_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
        this.config.exportRowLimit,
      ),
      section(
        db,
        'sessions',
        'id, host, created_at, expires_at, revoked_at',
        'workspace_id = $1',
        [workspaceId],
        'created_at',
      ),
      section(
        db,
        'abuse_limit_counters',
        'subject_kind, subject_id, operation, window_start, window_seconds, count',
        'workspace_id = $1',
        [workspaceId],
        'window_start',
      ),
    ]);
    const deletion = await section(
      db,
      'workspace_deletions',
      'requested_at, purge_after, cancelled_at, completed_at, reason',
      'workspace_id = $1',
      [workspaceId],
    );
    return {
      formatVersion: 1,
      exportedAt: new Date(now).toISOString(),
      workspace: workspace[0] ?? null,
      domains,
      members,
      credentials,
      access: { gatewayKeys, mcpGrants, flowKeys, flowKeyOperations },
      quota: {
        snapshots: quotaSnapshots,
        counters: quotaCounters,
        reservations: quotaReservations,
        admissions: quotaAdmissions,
        ledger: quotaLedger,
      },
      jobs,
      auditEvents,
      sessions,
      abuseLimitCounters: abuseCounters,
      deletion: deletion[0] ?? null,
      limits: {
        exportRowLimit: this.config.exportRowLimit,
        deletionRetentionDays: this.config.deletionRetentionDays,
        auditRetentionDays: this.config.auditRetentionDays,
      },
    };
  }
}

const EXPORT_COLUMNS = 'id, workspace_id, document, bytes, checksum, created_at, expires_at';

function exportSummary(row: ExportRow): ExportSummary {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    createdAt: asIso(row.created_at),
    expiresAt: asIso(row.expires_at),
    bytes: asNumber(row.bytes),
    checksum: row.checksum,
  };
}
