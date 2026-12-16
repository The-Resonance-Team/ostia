import type { R2AccessKeyRevocation, R2Jurisdiction, R2KeyPermission } from '@ostia/contracts';
import type { SqlDatabase } from '../../../platform/database';
import { asIso, asIsoOrNull } from '../../../platform/database-values';

/** One issued R2 key as the API recorded it; the secret is never stored. */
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
  readonly revocation?: R2AccessKeyRevocation;
};

/** The record of a revoke attempt: a provider failure stays visible on the key. */
export type R2KeyRevocationPatch = {
  readonly revokedAt?: string;
  readonly revocation?: R2AccessKeyRevocation;
};

/** The Nest token for the R2 key store. */
export const R2_KEY_STORE = Symbol('R2_KEY_STORE');

/** Where issued R2 keys live. A test swaps the in-memory store in. */
export interface R2KeyStore {
  insert(record: R2KeyRecord): Promise<R2KeyRecord>;
  get(workspaceId: string, id: string): Promise<R2KeyRecord | undefined>;
  list(workspaceId: string): Promise<R2KeyRecord[]>;
  updateRevocation(
    workspaceId: string,
    id: string,
    patch: R2KeyRevocationPatch,
  ): Promise<R2KeyRecord | undefined>;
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
  revocation: R2AccessKeyRevocation | null;
};

const COLUMNS =
  'id, workspace_id, account, account_id, bucket, jurisdiction, permission, label, expires_at, access_key_id, endpoint, created_at, revoked_at, revocation';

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
    ...(row.revocation && { revocation: row.revocation }),
  };
}

/** PostgreSQL-backed R2 key records, scoped by Workspace row-level security. */
export class PostgresR2KeyStore implements R2KeyStore {
  constructor(private readonly db: SqlDatabase) {}

  async insert(value: R2KeyRecord): Promise<R2KeyRecord> {
    return await this.db.withWorkspace(value.workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `INSERT INTO cloudflare_r2_keys
           (id, workspace_id, account, account_id, bucket, jurisdiction, permission, label,
            expires_at, access_key_id, endpoint)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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

  async updateRevocation(
    workspaceId: string,
    id: string,
    patch: R2KeyRevocationPatch,
  ): Promise<R2KeyRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `UPDATE cloudflare_r2_keys
            SET revoked_at = COALESCE($3::timestamptz, revoked_at),
                revocation = $4
          WHERE workspace_id = $1 AND id = $2
          RETURNING ${COLUMNS}`,
        [workspaceId, id, patch.revokedAt ?? null, patch.revocation ?? null],
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }
}
