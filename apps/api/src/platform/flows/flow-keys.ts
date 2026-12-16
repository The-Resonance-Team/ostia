import { createHash, randomUUID } from 'node:crypto';
import { AuditLog } from '../audit/audit-log';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asIsoOrNull } from '../database-values';
import type { AuditActor } from '../identity/principal';
import { FlowCatalog } from './flow-catalog';

export type FlowKeyStatus = 'active' | 'expired' | 'revoked' | 'rotated';

/** One versioned key of one Flow in one Workspace. */
export type FlowKeyRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly flowId: string;
  readonly version: number;
  readonly status: FlowKeyStatus;
  readonly issuedAt: string;
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  readonly rotatedTo: string | null;
};

export class FlowKeyNotFoundError extends Error {
  constructor(readonly keyId: string) {
    super(`Flow key ${keyId} does not exist`);
    this.name = 'FlowKeyNotFoundError';
  }
}

export class KeyIdempotencyConflictError extends Error {
  constructor(readonly idempotencyKey: string) {
    super(`Idempotency key ${idempotencyKey} was used for a different key operation`);
    this.name = 'KeyIdempotencyConflictError';
  }
}

export class KeyNotActiveError extends Error {
  constructor(
    readonly keyId: string,
    readonly status: FlowKeyStatus,
  ) {
    super(`Flow key ${keyId} is ${status}, not active`);
    this.name = 'KeyNotActiveError';
  }
}

type KeyRow = {
  id: string;
  workspace_id: string;
  flow_id: string;
  version: number;
  status: FlowKeyStatus;
  issued_at: unknown;
  expires_at: unknown;
  revoked_at: unknown;
  rotated_to: string | null;
};

type OperationRow = {
  workspace_id: string;
  idempotency_key: string;
  operation: 'grant' | 'rotate' | 'revoke';
  fingerprint: string;
  key_id: string;
};

type OperationInput = {
  workspaceId: string;
  idempotencyKey: string;
  operation: 'grant' | 'rotate' | 'revoke';
  fingerprint: string;
  keyId: string;
};

const KEY_COLUMNS =
  'id, workspace_id, flow_id, version, status, issued_at, expires_at, revoked_at, rotated_to';

function flowKey(row: KeyRow): FlowKeyRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    flowId: row.flow_id,
    version: row.version,
    status: row.status,
    issuedAt: asIso(row.issued_at),
    expiresAt: asIsoOrNull(row.expires_at),
    revokedAt: asIsoOrNull(row.revoked_at),
    rotatedTo: row.rotated_to,
  };
}

function fingerprint(value: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function assertIdempotencyKey(value: string): void {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200)
    throw new Error('Idempotency key must be between 8 and 200 characters');
}

function assertExpiry(value: string | undefined): string | null {
  if (value === undefined) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error('Expiry must be a valid timestamp');
  if (time <= Date.now()) throw new Error('Expiry must be in the future');
  return new Date(time).toISOString();
}

/**
 * Idempotent Flow key lifecycle: grant, rotate, revoke and expiry.
 *
 * Every mutation is one Workspace transaction that writes the key, the
 * idempotency record and the audit event together. A repeated idempotency key
 * returns the recorded key instead of issuing another one; a different request
 * under the same key is a typed conflict.
 */
export class FlowKeys {
  constructor(
    private readonly db: SqlDatabase,
    private readonly audit: AuditLog,
    private readonly catalog: FlowCatalog,
  ) {}

  async grant(input: {
    workspaceId: string;
    flowId: string;
    idempotencyKey: string;
    expiresAt?: string;
    actor: AuditActor;
  }): Promise<{ key: FlowKeyRecord; replayed: boolean }> {
    assertIdempotencyKey(input.idempotencyKey);
    const expiresAt = assertExpiry(input.expiresAt);
    const request = fingerprint({ operation: 'grant', flowId: input.flowId, expiresAt });
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'flow.keys:' + input.workspaceId,
      ]);
      const operation = await this.operation(db, input.workspaceId, input.idempotencyKey);
      if (operation) return await this.replay(db, operation, request);

      await this.catalog.requireEnabled(input.flowId, db);
      const version = await this.nextVersion(db, input.workspaceId, input.flowId);
      const id = randomUUID();
      const winner = await this.runOperation(db, {
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        operation: 'grant',
        fingerprint: request,
        keyId: id,
        mutate: async () => {
          await db.query(
            `INSERT INTO flow_keys (id, workspace_id, flow_id, version, expires_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, input.workspaceId, input.flowId, version, expiresAt],
          );
        },
      });
      if (winner) return winner;
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `flow.key.grant:${input.workspaceId}:${id}`,
        actor: input.actor,
        action: 'flow.key.grant',
        subject: input.flowId,
        metadata: { keyId: id, version, idempotencyKey: input.idempotencyKey },
      });
      return { key: (await this.key(db, input.workspaceId, id))!, replayed: false };
    });
  }

  async rotate(input: {
    workspaceId: string;
    keyId: string;
    idempotencyKey: string;
    expiresAt?: string;
    actor: AuditActor;
  }): Promise<{ key: FlowKeyRecord; previous: FlowKeyRecord; replayed: boolean }> {
    assertIdempotencyKey(input.idempotencyKey);
    const expiresAt = assertExpiry(input.expiresAt);
    const request = fingerprint({ operation: 'rotate', keyId: input.keyId, expiresAt });
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'flow.keys:' + input.workspaceId,
      ]);
      const operation = await this.operation(db, input.workspaceId, input.idempotencyKey);
      if (operation) {
        const replayed = await this.replay(db, operation, request);
        const current = (await this.key(db, input.workspaceId, input.keyId))!;
        return { key: replayed.key, previous: current, replayed: true };
      }
      const previous = await this.lock(db, input.workspaceId, input.keyId);
      if (!previous) throw new FlowKeyNotFoundError(input.keyId);
      if (previous.status !== 'active') throw new KeyNotActiveError(input.keyId, previous.status);
      const version = await this.nextVersion(db, input.workspaceId, previous.flow_id);
      const id = randomUUID();
      const winner = await this.runOperation(db, {
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        operation: 'rotate',
        fingerprint: request,
        keyId: id,
        mutate: async () => {
          await db.query(
            `INSERT INTO flow_keys (id, workspace_id, flow_id, version, expires_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [
              id,
              input.workspaceId,
              previous.flow_id,
              version,
              expiresAt ?? (previous.expires_at ? asIso(previous.expires_at) : null),
            ],
          );
          await db.query(`UPDATE flow_keys SET status = 'rotated', rotated_to = $2 WHERE id = $1`, [
            input.keyId,
            id,
          ]);
        },
      });
      if (winner) {
        const current = (await this.key(db, input.workspaceId, input.keyId))!;
        return { key: winner.key, previous: current, replayed: true };
      }
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `flow.key.rotate:${input.workspaceId}:${id}`,
        actor: input.actor,
        action: 'flow.key.rotate',
        subject: previous.flow_id,
        metadata: { fromKeyId: input.keyId, toKeyId: id, version },
      });
      return {
        key: (await this.key(db, input.workspaceId, id))!,
        previous: (await this.key(db, input.workspaceId, input.keyId))!,
        replayed: false,
      };
    });
  }

  async revoke(input: {
    workspaceId: string;
    keyId: string;
    idempotencyKey: string;
    actor: AuditActor;
  }): Promise<{ key: FlowKeyRecord; replayed: boolean }> {
    assertIdempotencyKey(input.idempotencyKey);
    const request = fingerprint({ operation: 'revoke', keyId: input.keyId });
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'flow.keys:' + input.workspaceId,
      ]);
      const operation = await this.operation(db, input.workspaceId, input.idempotencyKey);
      if (operation) return await this.replay(db, operation, request);
      const current = await this.lock(db, input.workspaceId, input.keyId);
      if (!current) throw new FlowKeyNotFoundError(input.keyId);
      const changed = current.status !== 'revoked';
      const winner = await this.runOperation(db, {
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
        operation: 'revoke',
        fingerprint: request,
        keyId: input.keyId,
        mutate: async () => {
          if (changed)
            await db.query(
              `UPDATE flow_keys SET status = 'revoked', revoked_at = now() WHERE id = $1`,
              [input.keyId],
            );
        },
      });
      if (winner) return { ...winner, replayed: true };
      if (changed) {
        await this.audit.append(db, {
          workspaceId: input.workspaceId,
          eventKey: `flow.key.revoke:${input.workspaceId}:${input.keyId}`,
          actor: input.actor,
          action: 'flow.key.revoke',
          subject: current.flow_id,
          metadata: { keyId: input.keyId },
        });
      }
      return { key: (await this.key(db, input.workspaceId, input.keyId))!, replayed: !changed };
    });
  }

  /**
   * Marks active keys past their expiry. `at` is injectable so a test can
   * expire a key without waiting; each expiry is audited once.
   */
  async expire(input: {
    workspaceId: string;
    at?: Date;
    actor: AuditActor;
  }): Promise<{ expired: FlowKeyRecord[] }> {
    const at = (input.at ?? new Date()).toISOString();
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'flow.keys:' + input.workspaceId,
      ]);
      const rows = await db.query<KeyRow>(
        `UPDATE flow_keys
            SET status = 'expired'
          WHERE workspace_id = $1 AND status = 'active'
            AND expires_at IS NOT NULL AND expires_at <= $2
          RETURNING ${KEY_COLUMNS}`,
        [input.workspaceId, at],
      );
      for (const row of rows) {
        await this.audit.append(db, {
          workspaceId: input.workspaceId,
          eventKey: `flow.key.expire:${input.workspaceId}:${row.id}`,
          actor: input.actor,
          action: 'flow.key.expire',
          subject: row.flow_id,
          metadata: { keyId: row.id, version: row.version },
        });
      }
      return { expired: rows.map(flowKey) };
    });
  }

  /**
   * Revokes every active key of one Flow in one Workspace.
   *
   * Retirement uses this: the Flow stops issuing, and live Control grants are
   * revoked with an audit row each. Keys that already ended are left alone.
   */
  async revokeAllForFlow(input: {
    workspaceId: string;
    flowId: string;
    actor: AuditActor;
  }): Promise<{ revoked: FlowKeyRecord[] }> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'flow.keys:' + input.workspaceId,
      ]);
      const rows = await db.query<KeyRow>(
        `UPDATE flow_keys
            SET status = 'revoked', revoked_at = now()
          WHERE workspace_id = $1 AND flow_id = $2 AND status = 'active'
          RETURNING ${KEY_COLUMNS}`,
        [input.workspaceId, input.flowId],
      );
      for (const row of rows) {
        await this.audit.append(db, {
          workspaceId: input.workspaceId,
          eventKey: `flow.key.revoke:${input.workspaceId}:${row.id}`,
          actor: input.actor,
          action: 'flow.key.revoke',
          subject: row.flow_id,
          metadata: { keyId: row.id, reason: 'flow-retired' },
        });
      }
      return { revoked: rows.map(flowKey) };
    });
  }

  async get(workspaceId: string, keyId: string): Promise<FlowKeyRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, (db) => this.key(db, workspaceId, keyId));
  }

  async list(workspaceId: string, flowId?: string): Promise<FlowKeyRecord[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<KeyRow>(
        `SELECT ${KEY_COLUMNS} FROM flow_keys
          WHERE workspace_id = $1 AND ($2::text IS NULL OR flow_id = $2)
          ORDER BY flow_id, version`,
        [workspaceId, flowId ?? null],
      );
      return rows.map(flowKey);
    });
  }

  private async key(
    db: Queryable,
    workspaceId: string,
    keyId: string,
  ): Promise<FlowKeyRecord | undefined> {
    const rows = await db.query<KeyRow>(
      `SELECT ${KEY_COLUMNS} FROM flow_keys WHERE workspace_id = $1 AND id = $2`,
      [workspaceId, keyId],
    );
    return rows[0] ? flowKey(rows[0]) : undefined;
  }

  private async lock(
    db: Queryable,
    workspaceId: string,
    keyId: string,
  ): Promise<KeyRow | undefined> {
    const rows = await db.query<KeyRow>(
      `SELECT ${KEY_COLUMNS} FROM flow_keys WHERE workspace_id = $1 AND id = $2 FOR UPDATE`,
      [workspaceId, keyId],
    );
    return rows[0];
  }

  private async nextVersion(db: Queryable, workspaceId: string, flowId: string): Promise<number> {
    const rows = await db.query<{ version: number }>(
      `SELECT coalesce(max(version), 0) + 1 AS version FROM flow_keys
        WHERE workspace_id = $1 AND flow_id = $2`,
      [workspaceId, flowId],
    );
    return rows[0]!.version;
  }

  private async operation(
    db: Queryable,
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<OperationRow | undefined> {
    const rows = await db.query<OperationRow>(
      `SELECT workspace_id, idempotency_key, operation, fingerprint, key_id
         FROM flow_key_operations WHERE workspace_id = $1 AND idempotency_key = $2`,
      [workspaceId, idempotencyKey],
    );
    return rows[0];
  }

  private async replay(
    db: Queryable,
    operation: OperationRow,
    request: string,
  ): Promise<{ key: FlowKeyRecord; replayed: boolean }> {
    if (operation.fingerprint !== request)
      throw new KeyIdempotencyConflictError(operation.idempotency_key);
    const found = await this.key(db, operation.workspace_id, operation.key_id);
    if (!found) throw new FlowKeyNotFoundError(operation.key_id);
    return { key: found, replayed: true };
  }

  /**
   * Runs a mutation and its idempotency record in one savepoint.
   *
   * A concurrent request with the same key wins the primary key: this one
   * rolls its whole mutation back and answers from the winner's record.
   */
  private async runOperation(
    db: Queryable,
    input: OperationInput & { mutate: () => Promise<void> },
  ): Promise<{ key: FlowKeyRecord; replayed: boolean } | undefined> {
    await db.query('SAVEPOINT flow_key_operation');
    await input.mutate();
    const inserted = await db.query<{ key_id: string }>(
      `INSERT INTO flow_key_operations
         (workspace_id, idempotency_key, operation, fingerprint, key_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, idempotency_key) DO NOTHING
       RETURNING key_id`,
      [input.workspaceId, input.idempotencyKey, input.operation, input.fingerprint, input.keyId],
    );
    if (inserted[0]) {
      await db.query('RELEASE SAVEPOINT flow_key_operation');
      return undefined;
    }
    await db.query('ROLLBACK TO SAVEPOINT flow_key_operation');
    const operation = await this.operation(db, input.workspaceId, input.idempotencyKey);
    return await this.replay(db, operation!, input.fingerprint);
  }
}
