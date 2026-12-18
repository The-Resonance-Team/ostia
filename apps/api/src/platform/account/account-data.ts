import { createHash, randomUUID } from 'node:crypto';
import { AuditLog } from '../audit/audit-log';
import type { AuditActor } from '../identity/principal';
import { asIso, asIsoOrNull, asJson, asNumber } from '../database-values';
import type { SqlDatabase } from '../database';
import {
  DEFAULT_ACCOUNT_RETENTION_DAYS,
  DEFAULT_EXPORT_TTL_SECONDS,
  type PlatformConfig,
} from '../platform-config';
import type { MembershipRole, WorkspaceStore } from '../workspaces/workspace-store';

/** The user is not a member of the Workspace the request named. */
export class AccountNotMemberError extends Error {
  constructor() {
    super('You are not a member of this Workspace');
    this.name = 'AccountNotMemberError';
  }
}

/** The Workspace is deleted (or being deleted) and cannot export or act. */
export class WorkspaceUnavailableError extends Error {
  constructor() {
    super('This Workspace is deleted or pending deletion');
    this.name = 'WorkspaceUnavailableError';
  }
}

/** An export id that does not exist, belongs to someone else, or expired. */
export class ExportNotFoundError extends Error {
  constructor() {
    super('The export was not found or has expired');
    this.name = 'ExportNotFoundError';
  }
}

/** Deletion is refused while the user owns a Workspace with other members. */
export class AccountDeletionBlockedError extends Error {
  constructor(readonly workspaces: readonly string[]) {
    super(`Transfer ownership or remove the other members first: ${workspaces.join(', ')}`);
    this.name = 'AccountDeletionBlockedError';
  }
}

export type AccountWorkspace = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly host: string;
  readonly role: MembershipRole;
};

export type AccountProfile = {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly createdAt: string;
  };
  readonly workspaces: readonly AccountWorkspace[];
  readonly beta: {
    readonly plan: 'free-beta';
    readonly admitted: boolean;
    readonly retentionDays: number;
    readonly exportTtlSeconds: number;
  };
};

export type ExportRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly bytes: number;
  readonly checksum: string;
  readonly createdAt: string;
  readonly expiresAt: string;
};

export type AccountExportDocument = {
  readonly format: 'ostia.account-export';
  readonly version: 1;
  readonly generatedAt: string;
  readonly note: string;
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
  };
  readonly workspace: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly host: string | null;
    readonly role: MembershipRole;
    readonly createdAt: string;
  };
  readonly credentials: readonly Record<string, unknown>[];
  readonly accounts: readonly Record<string, unknown>[];
  readonly access: {
    readonly gatewayKeys: readonly Record<string, unknown>[];
    readonly mcpGrants: readonly Record<string, unknown>[];
    readonly flowKeys: readonly Record<string, unknown>[];
  };
  readonly quota: {
    readonly counters: readonly Record<string, unknown>[];
    readonly admissions: number;
    readonly ledgerEntries: number;
  };
  readonly jobs: readonly Record<string, unknown>[];
  readonly collectors: readonly Record<string, unknown>[];
  readonly preferences: readonly Record<string, unknown>[];
  readonly audit: {
    readonly total: number;
    readonly returned: number;
    readonly events: readonly Record<string, unknown>[];
  };
};

export type DeletionSummary = {
  readonly requestedAt: string;
  readonly purgeAfter: string;
  readonly workspacesMarked: readonly string[];
  readonly workspacesLeft: readonly string[];
  readonly workspacesKept: readonly string[];
};

export type PurgeReport = {
  readonly workspaces: number;
  readonly users: number;
  readonly abuseCounters: number;
  readonly deletionRecords: number;
};

const AUDIT_EXPORT_LIMIT = 500;
const COLLECTOR_EXPORT_LIMIT = 100;
const JOB_EXPORT_LIMIT = 200;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

type UserRow = {
  id: string;
  email: string;
  display_name: string | null;
  created_at: unknown;
  deleted_at: unknown;
  purge_after: unknown;
};

type WorkspaceRow = {
  id: string;
  slug: string;
  name: string;
  created_at: unknown;
  deleted_at: unknown;
  purge_after: unknown;
};

type ExportRow = {
  id: string;
  workspace_id: string;
  bytes: number;
  checksum: string;
  created_at: unknown;
  expires_at: unknown;
};

/**
 * Account data: the profile a beta user sees, the export document, and the
 * two-phase deletion with its retention window.
 *
 * Deletion marks the Workspace immediately (host routing and sign-in stop),
 * keeps the data restorable for `OSTIA_ACCOUNT_RETENTION_DAYS`, and the
 * administrator purge hard-deletes it afterwards. Exports are tenant rows
 * with a TTL: the document is generated once and refused after
 * `OSTIA_EXPORT_TTL_SECONDS`. Credential values are never part of an export -
 * only their address and version.
 */
export class AccountData {
  constructor(
    private readonly db: SqlDatabase,
    private readonly workspaces: WorkspaceStore,
    private readonly audit: AuditLog,
    private readonly config: PlatformConfig,
  ) {}

  retentionDays(): number {
    return this.config.accountRetentionDays ?? DEFAULT_ACCOUNT_RETENTION_DAYS;
  }

  exportTtlSeconds(): number {
    return this.config.exportTtlSeconds ?? DEFAULT_EXPORT_TTL_SECONDS;
  }

  async profile(userId: string): Promise<AccountProfile> {
    const rows = await this.db.query<UserRow>(
      `SELECT id, email, display_name, created_at, deleted_at, purge_after
         FROM users WHERE id = $1`,
      [userId],
    );
    const user = rows[0];
    if (!user) throw new AccountNotMemberError();
    const memberships = await this.workspaces.listForUser(userId);
    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        createdAt: asIso(user.created_at),
      },
      workspaces: memberships.map((member) => ({
        id: member.workspaceId,
        slug: member.slug,
        name: member.name,
        host: member.host,
        role: member.role,
      })),
      beta: {
        plan: 'free-beta',
        admitted: true,
        retentionDays: this.retentionDays(),
        exportTtlSeconds: this.exportTtlSeconds(),
      },
    };
  }

  /**
   * Generates the export for one Workspace and stores it until its TTL.
   *
   * The document is built inside the Workspace transaction, so every tenant
   * table is read under row-level security and the stored row is written in
   * the same commit.
   */
  async requestExport(input: {
    userId: string;
    workspaceId: string;
    actor: AuditActor;
  }): Promise<ExportRecord> {
    const membership = await this.workspaces.membership(input.userId, input.workspaceId);
    if (!membership) throw new AccountNotMemberError();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const workspaceRows = await db.query<WorkspaceRow>(
        'SELECT id, slug, name, created_at, deleted_at, purge_after FROM workspaces WHERE id = $1',
        [input.workspaceId],
      );
      const workspace = workspaceRows[0];
      if (!workspace || workspace.deleted_at) throw new WorkspaceUnavailableError();
      const userRows = await db.query<UserRow>(
        'SELECT id, email, display_name, created_at, deleted_at, purge_after FROM users WHERE id = $1',
        [input.userId],
      );
      const user = userRows[0];
      if (!user) throw new AccountNotMemberError();
      const hostRows = await db.query<{ host: string }>(
        `SELECT host FROM workspace_domains WHERE workspace_id = $1 AND kind = 'subdomain'`,
        [input.workspaceId],
      );

      const credentials = await db.query<Record<string, unknown>>(
        `SELECT provider, account, capability, field, version, key_version, created_at, updated_at
           FROM credentials WHERE workspace_id = $1 ORDER BY provider, account, capability, field`,
        [input.workspaceId],
      );
      const accounts = await db.query<Record<string, unknown>>(
        `SELECT provider, account, note, email, updated_at FROM account_metadata
          WHERE workspace_id = $1 ORDER BY provider, account`,
        [input.workspaceId],
      );
      const gatewayKeys = await db.query<Record<string, unknown>>(
        `SELECT id, label, scopes, created_at, revoked_at FROM gateway_keys
          WHERE workspace_id = $1 ORDER BY created_at`,
        [input.workspaceId],
      );
      const mcpGrants = await db.query<Record<string, unknown>>(
        `SELECT id, client_id, scopes, created_at, expires_at, revoked_at FROM mcp_oauth_grants
          WHERE workspace_id = $1 ORDER BY created_at`,
        [input.workspaceId],
      );
      const flowKeys = await db.query<Record<string, unknown>>(
        `SELECT id, flow_id, version, status, issued_at, expires_at, revoked_at
           FROM flow_keys WHERE workspace_id = $1 ORDER BY issued_at`,
        [input.workspaceId],
      );
      const counters = await db.query<Record<string, unknown>>(
        `SELECT scope, metric, window_key, unit, capacity, used, reserved, version, updated_at
           FROM quota_counters WHERE workspace_id = $1 ORDER BY scope, metric, window_key`,
        [input.workspaceId],
      );
      const admissions = await db.query<{ count: unknown }>(
        'SELECT count(*) AS count FROM quota_admissions WHERE workspace_id = $1',
        [input.workspaceId],
      );
      const ledger = await db.query<{ count: unknown }>(
        'SELECT count(*) AS count FROM quota_ledger WHERE workspace_id = $1',
        [input.workspaceId],
      );
      const jobs = await db.query<Record<string, unknown>>(
        `SELECT id, kind, status, attempts, max_attempts, created_at, completed_at, last_error
           FROM jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [input.workspaceId, JOB_EXPORT_LIMIT],
      );
      const collectors = await db.query<Record<string, unknown>>(
        `SELECT provider, capability, account, status, started_at, finished_at, error
           FROM collector_runs WHERE workspace_id = $1 ORDER BY started_at DESC LIMIT $2`,
        [input.workspaceId, COLLECTOR_EXPORT_LIMIT],
      );
      const preferences = await db.query<Record<string, unknown>>(
        'SELECT name, value, updated_at FROM control_preferences WHERE workspace_id = $1',
        [input.workspaceId],
      );
      const auditTotal = await db.query<{ count: unknown }>(
        'SELECT count(*) AS count FROM audit_events WHERE workspace_id = $1',
        [input.workspaceId],
      );
      const auditEvents = await db.query<Record<string, unknown>>(
        `SELECT actor_kind, actor_id, action, subject, metadata, created_at
           FROM audit_events WHERE workspace_id = $1 ORDER BY id DESC LIMIT $2`,
        [input.workspaceId, AUDIT_EXPORT_LIMIT],
      );

      const document: AccountExportDocument = {
        format: 'ostia.account-export',
        version: 1,
        generatedAt: new Date().toISOString(),
        note: 'Credential values are not exported: they stay encrypted in the Credential store. Reconnect a Provider to replace one.',
        user: { id: user.id, email: user.email, displayName: user.display_name },
        workspace: {
          id: workspace.id,
          slug: workspace.slug,
          name: workspace.name,
          host: hostRows[0]?.host ?? null,
          role: membership.role,
          createdAt: asIso(workspace.created_at),
        },
        credentials: credentials.map((row) => ({
          provider: row.provider,
          account: row.account,
          capability: row.capability,
          field: row.field,
          version: asNumber(row.version),
          keyVersion: row.key_version,
          createdAt: asIso(row.created_at),
          updatedAt: asIso(row.updated_at),
        })),
        accounts: accounts.map((row) => ({
          provider: row.provider,
          account: row.account,
          note: row.note,
          email: row.email,
          updatedAt: asIso(row.updated_at),
        })),
        access: {
          gatewayKeys: gatewayKeys.map((row) => ({
            id: row.id,
            label: row.label,
            scopes: row.scopes,
            createdAt: asIso(row.created_at),
            revokedAt: asIsoOrNull(row.revoked_at),
          })),
          mcpGrants: mcpGrants.map((row) => ({
            id: row.id,
            clientId: row.client_id,
            scopes: row.scopes,
            createdAt: asIso(row.created_at),
            expiresAt: asIso(row.expires_at),
            revokedAt: asIsoOrNull(row.revoked_at),
          })),
          flowKeys: flowKeys.map((row) => ({
            id: row.id,
            flowId: row.flow_id,
            version: asNumber(row.version),
            status: row.status,
            issuedAt: asIso(row.issued_at),
            expiresAt: asIsoOrNull(row.expires_at),
            revokedAt: asIsoOrNull(row.revoked_at),
          })),
        },
        quota: {
          counters: counters.map((row) => ({
            scope: row.scope,
            metric: row.metric,
            windowKey: row.window_key,
            unit: row.unit,
            capacity: asNumber(row.capacity),
            used: asNumber(row.used),
            reserved: asNumber(row.reserved),
            version: asNumber(row.version),
            updatedAt: asIso(row.updated_at),
          })),
          admissions: asNumber(admissions[0]?.count ?? 0),
          ledgerEntries: asNumber(ledger[0]?.count ?? 0),
        },
        jobs: jobs.map((row) => ({
          id: row.id,
          kind: row.kind,
          status: row.status,
          attempts: asNumber(row.attempts),
          maxAttempts: asNumber(row.max_attempts),
          createdAt: asIso(row.created_at),
          completedAt: asIsoOrNull(row.completed_at),
          lastError: row.last_error,
        })),
        collectors: collectors.map((row) => ({
          provider: row.provider,
          capability: row.capability,
          account: row.account,
          status: row.status,
          startedAt: asIso(row.started_at),
          finishedAt: asIso(row.finished_at),
          error: row.error,
        })),
        preferences: preferences.map((row) => ({
          name: row.name,
          value: asJson(row.value),
          updatedAt: asIso(row.updated_at),
        })),
        audit: {
          total: asNumber(auditTotal[0]?.count ?? 0),
          returned: auditEvents.length,
          events: auditEvents.map((row) => ({
            actorKind: row.actor_kind,
            actorId: row.actor_id,
            action: row.action,
            subject: row.subject,
            metadata: asJson(row.metadata),
            createdAt: asIso(row.created_at),
          })),
        },
      };

      const serialized = JSON.stringify(document);
      const record: ExportRecord = {
        id: randomUUID(),
        workspaceId: input.workspaceId,
        bytes: Buffer.byteLength(serialized),
        checksum: sha256(serialized),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + this.exportTtlSeconds() * 1000).toISOString(),
      };
      await db.query(
        `INSERT INTO workspace_exports
           (id, workspace_id, requested_by, document, bytes, checksum, expires_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
        [
          record.id,
          input.workspaceId,
          input.userId,
          serialized,
          record.bytes,
          record.checksum,
          record.expiresAt,
        ],
      );
      // Expired exports are useless; pruning here keeps the tenant clean
      // without a maintenance role that bypasses row-level security.
      await db.query(
        'DELETE FROM workspace_exports WHERE workspace_id = $1 AND expires_at <= now()',
        [input.workspaceId],
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `account.export:${input.workspaceId}:${record.id}`,
        actor: input.actor,
        action: 'account.export_generated',
        subject: record.id,
        metadata: { bytes: record.bytes, checksum: record.checksum, expiresAt: record.expiresAt },
      });
      return record;
    });
  }

  async listExports(input: { userId: string; workspaceId: string }): Promise<ExportRecord[]> {
    if (!(await this.workspaces.membership(input.userId, input.workspaceId))) {
      throw new AccountNotMemberError();
    }
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<ExportRow>(
        `SELECT id, workspace_id, bytes, checksum, created_at, expires_at
           FROM workspace_exports
          WHERE workspace_id = $1 AND requested_by = $2 AND expires_at > now()
          ORDER BY created_at DESC`,
        [input.workspaceId, input.userId],
      );
      return rows.map(exportRecord);
    });
  }

  /** The stored document, only for its requester and only before its TTL. */
  async readExport(input: {
    userId: string;
    workspaceId: string;
    exportId: string;
    actor: AuditActor;
  }): Promise<{ record: ExportRecord; document: AccountExportDocument }> {
    if (!(await this.workspaces.membership(input.userId, input.workspaceId))) {
      throw new AccountNotMemberError();
    }
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<ExportRow & { document: unknown }>(
        `SELECT id, workspace_id, bytes, checksum, created_at, expires_at, document
           FROM workspace_exports
          WHERE id = $1 AND workspace_id = $2 AND requested_by = $3 AND expires_at > now()`,
        [input.exportId, input.workspaceId, input.userId],
      );
      const row = rows[0];
      if (!row) throw new ExportNotFoundError();
      const record = exportRecord(row);
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `account.export_download:${input.workspaceId}:${record.id}:${input.userId}`,
        actor: input.actor,
        action: 'account.export_downloaded',
        subject: record.id,
        metadata: { bytes: record.bytes, checksum: record.checksum },
      });
      return { record, document: asJson<AccountExportDocument>(row.document) };
    });
  }

  /**
   * Requests deletion of the user's account.
   *
   * A Workspace where the user is the only member is marked deleted; in a
   * shared Workspace the user leaves (a member) or deletion is refused (an
   * owner must transfer ownership first). Sessions and pending handoff codes
   * are revoked, the user row is marked deleted and a purge time is recorded.
   */
  async deleteAccount(input: { userId: string; actor: AuditActor }): Promise<DeletionSummary> {
    const rows = await this.db.query<UserRow>(
      'SELECT id, email, display_name, created_at, deleted_at, purge_after FROM users WHERE id = $1',
      [input.userId],
    );
    const user = rows[0];
    if (!user || user.deleted_at) throw new AccountNotMemberError();
    const memberships = await this.workspaces.listForUser(input.userId);
    const plan = await Promise.all(
      memberships.map(async (member) => {
        const counts = await this.db.query<{ members: unknown }>(
          'SELECT count(*) AS members FROM workspace_memberships WHERE workspace_id = $1',
          [member.workspaceId],
        );
        const others = asNumber(counts[0]?.members ?? 1) - 1;
        return { member, others };
      }),
    );
    const blocked = plan
      .filter(({ member, others }) => others > 0 && member.role === 'owner')
      .map(({ member }) => member.slug);
    if (blocked.length > 0) throw new AccountDeletionBlockedError(blocked);

    const retention = this.retentionDays();
    const purgeAfter = daysFromNow(retention);
    const marked: string[] = [];
    const left: string[] = [];
    for (const { member, others } of plan) {
      await this.db.withWorkspace(member.workspaceId, async (db) => {
        await db.query(
          'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [input.userId],
        );
        await db.query('DELETE FROM auth_handoff_codes WHERE user_id = $1', [input.userId]);
        if (others === 0) {
          await db.query(
            'UPDATE workspaces SET deleted_at = now(), purge_after = $2 WHERE id = $1 AND deleted_at IS NULL',
            [member.workspaceId, purgeAfter.toISOString()],
          );
          marked.push(member.slug);
        } else {
          await db.query(
            'DELETE FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2',
            [member.workspaceId, input.userId],
          );
          left.push(member.slug);
        }
        await this.audit.append(db, {
          workspaceId: member.workspaceId,
          eventKey: `account.deletion_requested:${member.workspaceId}:${input.userId}`,
          actor: input.actor,
          action: 'account.deletion_requested',
          subject: input.userId,
          metadata: { purgeAfter: purgeAfter.toISOString(), workspaceMarked: others === 0 },
        });
      });
    }
    await this.db.transaction(async (db) => {
      await db.query(
        'UPDATE users SET deleted_at = now(), purge_after = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL',
        [input.userId, purgeAfter.toISOString()],
      );
      await db.query(
        `INSERT INTO account_deletions
           (id, user_hash, email_hash, purge_after, workspaces_marked, workspaces_kept, detail)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          randomUUID(),
          sha256(input.userId),
          sha256(user.email.trim().toLowerCase()),
          purgeAfter.toISOString(),
          marked.length,
          left.length,
          { retentionDays: retention },
        ],
      );
    });
    return {
      requestedAt: new Date().toISOString(),
      purgeAfter: purgeAfter.toISOString(),
      workspacesMarked: marked,
      workspacesLeft: left,
      workspacesKept: [],
    };
  }

  /**
   * Hard-deletes everything whose retention window ended.
   *
   * Only the administrator surface runs it. Deleting a Workspace cascades to
   * every tenant table; deleting a user removes the identity so a later
   * sign-in cannot resurrect it. Expired exports of a live Workspace are
   * pruned by that Workspace's own requests, under its row-level security.
   */
  async purgeExpired(now = new Date()): Promise<PurgeReport> {
    const at = now.toISOString();
    const workspaces = await this.db.query<{ id: string }>(
      'DELETE FROM workspaces WHERE deleted_at IS NOT NULL AND purge_after <= $1 RETURNING id',
      [at],
    );
    const users = await this.db.query<{ id: string }>(
      'DELETE FROM users WHERE deleted_at IS NOT NULL AND purge_after <= $1 RETURNING id',
      [at],
    );
    const counters = await this.db.query<{ count: number }>(
      `DELETE FROM abuse_limit_counters
        WHERE window_start < $1::timestamptz - interval '7 days'
        RETURNING count`,
      [at],
    );
    const records = await this.db.query<{ id: string }>(
      'UPDATE account_deletions SET purged_at = now() WHERE purged_at IS NULL AND purge_after <= $1 RETURNING id',
      [at],
    );
    return {
      workspaces: workspaces.length,
      users: users.length,
      abuseCounters: counters.length,
      deletionRecords: records.length,
    };
  }
}

function exportRecord(row: ExportRow): ExportRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    bytes: asNumber(row.bytes),
    checksum: row.checksum,
    createdAt: asIso(row.created_at),
    expiresAt: asIso(row.expires_at),
  };
}
