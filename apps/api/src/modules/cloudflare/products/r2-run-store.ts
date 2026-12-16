import type {
  R2BucketRunStatus,
  R2BucketRunStep,
  R2Jurisdiction,
  R2KeyPermission,
} from '@ostia/contracts';
import type { SqlDatabase } from '../../../platform/database';
import { asIso } from '../../../platform/database-values';
import type { R2TokenIntent } from './r2-key-store';

/**
 * One new-bucket Run as stored.
 *
 * The record is written before every provider write and updated by version,
 * so an interrupted Run leaves its intents behind for reconciliation instead
 * of losing them.
 */
export type R2RunRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly fingerprint: string;
  readonly status: R2BucketRunStatus;
  readonly account: string;
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly label: string;
  readonly expiresAt: string;
  readonly steps: readonly R2BucketRunStep[];
  readonly bucketCreated: boolean;
  readonly keyId?: string;
  readonly tokenId?: string;
  readonly pendingToken?: R2TokenIntent;
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
};

/** The fields a Run patch may change; everything else is immutable. */
export type R2RunPatch = Partial<
  Pick<
    R2RunRecord,
    | 'status'
    | 'steps'
    | 'bucketCreated'
    | 'keyId'
    | 'tokenId'
    | 'pendingToken'
    | 'error'
    | 'updatedAt'
  >
>;

/** Where Runs live; a test swaps the in-memory store in. */
export interface R2RunStore {
  /** Inserts, or returns the Run already recorded for this fingerprint. */
  create(record: R2RunRecord): Promise<{ record: R2RunRecord; created: boolean }>;
  get(workspaceId: string, id: string): Promise<R2RunRecord | undefined>;
  /** Optimistic update: undefined when the version moved under the caller. */
  update(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2RunPatch,
  ): Promise<R2RunRecord | undefined>;
}

/** The Nest token for the Run store. */
export const R2_RUN_STORE = Symbol('R2_RUN_STORE');

type RunRow = {
  id: string;
  workspace_id: string;
  fingerprint: string;
  status: R2BucketRunStatus;
  account: string;
  account_id: string;
  bucket: string;
  jurisdiction: R2Jurisdiction;
  permission: R2KeyPermission;
  label: string;
  expires_at: unknown;
  steps: R2BucketRunStep[];
  bucket_created: boolean;
  key_id: string | null;
  token_id: string | null;
  pending_token: R2TokenIntent | null;
  error: string | null;
  created_at: unknown;
  updated_at: unknown;
  version: number;
};

const COLUMNS =
  'id, workspace_id, fingerprint, status, account, account_id, bucket, jurisdiction, permission, label, expires_at, steps, bucket_created, key_id, token_id, pending_token, error, created_at, updated_at, version';

function record(row: RunRow): R2RunRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    fingerprint: row.fingerprint,
    status: row.status,
    account: row.account,
    accountId: row.account_id,
    bucket: row.bucket,
    jurisdiction: row.jurisdiction,
    permission: row.permission,
    label: row.label,
    expiresAt: asIso(row.expires_at),
    steps: row.steps,
    bucketCreated: row.bucket_created,
    ...(row.key_id && { keyId: row.key_id }),
    ...(row.token_id && { tokenId: row.token_id }),
    ...(row.pending_token && { pendingToken: row.pending_token }),
    ...(row.error && { error: row.error }),
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
    version: row.version,
  };
}

/** PostgreSQL-backed Runs, scoped by Workspace row-level security. */
export class PostgresR2RunStore implements R2RunStore {
  constructor(private readonly db: SqlDatabase) {}

  async create(value: R2RunRecord): Promise<{ record: R2RunRecord; created: boolean }> {
    return await this.db.withWorkspace(value.workspaceId, async (db) => {
      const rows = await db.query<RunRow>(
        `INSERT INTO cloudflare_r2_runs
           (id, workspace_id, fingerprint, status, account, account_id, bucket, jurisdiction,
            permission, label, expires_at, steps, bucket_created, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14)
         ON CONFLICT (workspace_id, fingerprint) DO NOTHING
         RETURNING ${COLUMNS}`,
        [
          value.id,
          value.workspaceId,
          value.fingerprint,
          value.status,
          value.account,
          value.accountId,
          value.bucket,
          value.jurisdiction,
          value.permission,
          value.label,
          value.expiresAt,
          JSON.stringify(value.steps),
          value.bucketCreated,
          value.error ?? null,
        ],
      );
      if (rows[0]) return { record: record(rows[0]), created: true };
      const existing = await db.query<RunRow>(
        `SELECT ${COLUMNS} FROM cloudflare_r2_runs WHERE workspace_id = $1 AND fingerprint = $2`,
        [value.workspaceId, value.fingerprint],
      );
      return { record: record(existing[0]!), created: false };
    });
  }

  async get(workspaceId: string, id: string): Promise<R2RunRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<RunRow>(
        `SELECT ${COLUMNS} FROM cloudflare_r2_runs WHERE workspace_id = $1 AND id = $2`,
        [workspaceId, id],
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }

  async update(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2RunPatch,
  ): Promise<R2RunRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<RunRow>(
        `UPDATE cloudflare_r2_runs
            SET status = COALESCE($4, status),
                steps = COALESCE($5::jsonb, steps),
                bucket_created = COALESCE($6, bucket_created),
                key_id = COALESCE($7, key_id),
                token_id = CASE WHEN $8::boolean THEN $9 ELSE token_id END,
                pending_token = CASE WHEN $10::boolean THEN $11::jsonb ELSE pending_token END,
                error = CASE WHEN $12::boolean THEN $13 ELSE error END,
                updated_at = now(),
                version = version + 1
          WHERE workspace_id = $1 AND id = $2 AND version = $3
          RETURNING ${COLUMNS}`,
        [
          workspaceId,
          id,
          expectedVersion,
          patch.status ?? null,
          patch.steps === undefined ? null : JSON.stringify(patch.steps),
          patch.bucketCreated ?? null,
          patch.keyId ?? null,
          'tokenId' in patch,
          patch.tokenId ?? null,
          'pendingToken' in patch,
          patch.pendingToken === undefined ? null : JSON.stringify(patch.pendingToken),
          'error' in patch,
          patch.error ?? null,
        ],
      );
      return rows[0] ? record(rows[0]) : undefined;
    });
  }
}
