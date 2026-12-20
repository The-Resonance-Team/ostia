import type { R2AccessKeyRevocation, R2Jurisdiction, R2KeyPermission } from '@ostia/contracts';
import type { SqlDatabase } from '../../../platform/database';
import { asIso, asIsoOrNull } from '../../../platform/database-values';

/**
 * What the API wrote down before creating a token, so an interrupted rotation
 * can find the token it may have created and revoke exactly that one.
 */
export type R2TokenIntent = {
  readonly accountId: string;
  readonly name: string;
  readonly resource: string;
  readonly groupId: string;
  readonly expiresAt: string;
  readonly startedAt: number;
};

/**
 * One R2 grant as the API recorded it.
 *
 * The record is the native Cloudflare grant: issuer, scope owner, key version,
 * handoff marker and rotation/revoke evidence. The secret is never a field.
 */
export type R2KeyRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly account: string;
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly label: string;
  readonly expiresAt: string;
  readonly accessKeyId: string;
  readonly endpoint: string;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly issuer: 'cloudflare';
  readonly keyVersion: number;
  /** The optimistic-concurrency version of this record. */
  readonly version: number;
  readonly actorKind?: string;
  readonly actorId?: string;
  readonly handoffAt?: string;
  readonly rotatedFrom?: string;
  readonly supersededBy?: string;
  readonly rotateRequestedAt?: string;
  readonly revokeRequestedAt?: string;
  readonly revokeConfirmedAt?: string;
  readonly revocation?: R2AccessKeyRevocation;
  readonly pendingToken?: R2TokenIntent;
};

/**
 * The fields a lifecycle update may change.
 *
 * A present key is written, including an explicit undefined for the nullable
 * fields (`revocation`, `pendingToken`, `rotateRequestedAt`) which clears
 * them; an absent key is left alone.
 */
export type R2KeyLifecyclePatch = {
  readonly revokedAt?: string;
  readonly revocation?: R2AccessKeyRevocation;
  readonly handoffAt?: string;
  readonly supersededBy?: string;
  readonly rotateRequestedAt?: string;
  readonly revokeRequestedAt?: string;
  readonly revokeConfirmedAt?: string;
  readonly pendingToken?: R2TokenIntent;
};

/** The Nest token for the R2 grant store. */
export const R2_KEY_STORE = Symbol('R2_KEY_STORE');

/** Where R2 grants live. A test swaps the in-memory store in. */
export interface R2KeyStore {
  insert(record: R2KeyRecord): Promise<R2KeyRecord>;
  get(workspaceId: string, id: string): Promise<R2KeyRecord | undefined>;
  list(workspaceId: string): Promise<R2KeyRecord[]>;
  /**
   * Applies one lifecycle patch only when the record is still at
   * `expectedVersion`; undefined means another transition won.
   */
  updateLifecycle(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2KeyLifecyclePatch,
  ): Promise<R2KeyRecord | undefined>;
  /** The grant that owns one provider token, for compensation after a crash. */
  findByAccessKeyId(workspaceId: string, accessKeyId: string): Promise<R2KeyRecord | undefined>;
}

type KeyRow = {
  id: string;
  workspace_id: string;
  account: string;
  account_id: string;
  bucket: string;
  jurisdiction: R2Jurisdiction;
  permission: R2KeyPermission;
  label: string;
  expires_at: unknown;
  access_key_id: string;
  endpoint: string;
  created_at: unknown;
  revoked_at: unknown;
  issuer: 'cloudflare';
  key_version: number;
  version: number;
  actor_kind: string | null;
  actor_id: string | null;
  handoff_at: unknown;
  rotated_from: string | null;
  superseded_by: string | null;
  rotate_requested_at: unknown;
  revoke_requested_at: unknown;
  revoke_confirmed_at: unknown;
  revocation: R2AccessKeyRevocation | null;
  pending_token: R2TokenIntent | null;
};

const COLUMNS =
  'id, workspace_id, account, account_id, bucket, jurisdiction, permission, label, expires_at, access_key_id, endpoint, created_at, revoked_at, issuer, key_version, version, actor_kind, actor_id, handoff_at, rotated_from, superseded_by, rotate_requested_at, revoke_requested_at, revoke_confirmed_at, revocation, pending_token';

function record(row: KeyRow): R2KeyRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    account: row.account,
    accountId: row.account_id,
    bucket: row.bucket,
    jurisdiction: row.jurisdiction,
    permission: row.permission,
    label: row.label,
    expiresAt: asIso(row.expires_at),
    accessKeyId: row.access_key_id,
    endpoint: row.endpoint,
    createdAt: asIso(row.created_at),
    revokedAt: asIsoOrNull(row.revoked_at),
    issuer: row.issuer,
    keyVersion: row.key_version,
    version: row.version,
    ...(row.actor_kind !== null && { actorKind: row.actor_kind }),
    ...(row.actor_id !== null && { actorId: row.actor_id }),
    ...(row.handoff_at !== null && { handoffAt: asIso(row.handoff_at) }),
    ...(row.rotated_from !== null && { rotatedFrom: row.rotated_from }),
    ...(row.superseded_by !== null && { supersededBy: row.superseded_by }),
    ...(row.rotate_requested_at !== null && {
      rotateRequestedAt: asIso(row.rotate_requested_at),
    }),
    ...(row.revoke_requested_at !== null && {
      revokeRequestedAt: asIso(row.revoke_requested_at),
    }),
    ...(row.revoke_confirmed_at !== null && {
      revokeConfirmedAt: asIso(row.revoke_confirmed_at),
    }),
    ...(row.revocation !== null && { revocation: row.revocation }),
    ...(row.pending_token !== null && { pendingToken: row.pending_token }),
  };
}

/** The patch field, its column and the cast the parameter needs. */
const LIFECYCLE_COLUMNS = {
  revokedAt: ['revoked_at', 'timestamptz'],
  revocation: ['revocation', 'text'],
  handoffAt: ['handoff_at', 'timestamptz'],
  supersededBy: ['superseded_by', 'uuid'],
  rotateRequestedAt: ['rotate_requested_at', 'timestamptz'],
  revokeRequestedAt: ['revoke_requested_at', 'timestamptz'],
  revokeConfirmedAt: ['revoke_confirmed_at', 'timestamptz'],
  pendingToken: ['pending_token', 'jsonb'],
} as const;

type LifecycleField = keyof typeof LIFECYCLE_COLUMNS;

/** PostgreSQL-backed R2 grants, scoped by Workspace row-level security. */
export class PostgresR2KeyStore implements R2KeyStore {
  constructor(private readonly db: SqlDatabase) {}

  async insert(value: R2KeyRecord): Promise<R2KeyRecord> {
    return await this.db.withWorkspace(value.workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `INSERT INTO cloudflare_r2_keys
           (id, workspace_id, account, account_id, bucket, jurisdiction, permission, label,
            expires_at, access_key_id, endpoint, issuer, key_version, actor_kind, actor_id,
            handoff_at, rotated_from)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         RETURNING ${COLUMNS}`,
        [
          value.id,
          value.workspaceId,
          value.account,
          value.accountId,
          value.bucket,
          value.jurisdiction,
          value.permission,
          value.label,
          value.expiresAt,
          value.accessKeyId,
          value.endpoint,
          value.issuer,
          value.keyVersion,
          value.actorKind ?? null,
          value.actorId ?? null,
          value.handoffAt ?? null,
          value.rotatedFrom ?? null,
        ],
      );
      return record(rows[0]!);
    });
  }

  async get(workspaceId: string, id: string): Promise<R2KeyRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `SELECT ${COLUMNS} FROM cloudflare_r2_keys WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, id],
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }

  async list(workspaceId: string): Promise<R2KeyRecord[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `SELECT ${COLUMNS} FROM cloudflare_r2_keys WHERE workspace_id = $1 ORDER BY created_at DESC`,
        [workspaceId],
      );
      return rows.map(record);
    });
  }

  async updateLifecycle(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2KeyLifecyclePatch,
  ): Promise<R2KeyRecord | undefined> {
    const sets: string[] = [];
    const values: unknown[] = [workspaceId, id, expectedVersion];
    for (const field of Object.keys(LIFECYCLE_COLUMNS) as LifecycleField[]) {
      if (!(field in patch)) continue;
      const [column, cast] = LIFECYCLE_COLUMNS[field];
      const value = patch[field];
      values.push(
        field === 'pendingToken' && value !== undefined ? JSON.stringify(value) : (value ?? null),
      );
      sets.push(`${column} = $${values.length}::${cast}`);
    }
    if (sets.length === 0) {
      const current = await this.get(workspaceId, id);
      return current?.version === expectedVersion ? current : undefined;
    }
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `UPDATE cloudflare_r2_keys
            SET ${sets.join(', ')}, version = version + 1
          WHERE workspace_id = $1 AND id = $2 AND version = $3
          RETURNING ${COLUMNS}`,
        values,
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }

  async findByAccessKeyId(
    workspaceId: string,
    accessKeyId: string,
  ): Promise<R2KeyRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `SELECT ${COLUMNS} FROM cloudflare_r2_keys
          WHERE workspace_id = $1 AND access_key_id = $2
          ORDER BY key_version DESC
          LIMIT 1`,
        [workspaceId, accessKeyId],
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }
}
