import { randomUUID } from 'node:crypto';
import type { Queryable, SqlDatabase } from '../database';
import type { AuditActor } from '../identity/principal';
import { open, seal, type CredentialContext, type Envelope } from './envelope';
import type { Keyring } from './keyring';

/** One Credential field, addressed the same way the Control snapshot addresses it. */
export type CredentialAddress = {
  readonly workspaceId: string;
  readonly provider: string;
  readonly account: string;
  readonly capability: string;
  readonly field: string;
};

/** What a list or a write may answer: never a value. */
export type CredentialMetadata = {
  readonly id: string;
  readonly provider: string;
  readonly account: string;
  readonly capability: string;
  readonly field: string;
  readonly version: number;
  readonly keyVersion: string;
  readonly updatedAt: string;
};

/** Ciphertext-only copy of one row, for recovery into a fresh database. */
export type CredentialBackup = {
  readonly address: CredentialAddress;
  readonly version: number;
  readonly keyVersion: string;
  readonly wrappedDek: Buffer;
  readonly nonce: Buffer;
  readonly authTag: Buffer;
  readonly ciphertext: Buffer;
};

export class CredentialNotFoundError extends Error {
  constructor() {
    super('The Credential does not exist');
    this.name = 'CredentialNotFoundError';
  }
}

export class CredentialConflictError extends Error {
  constructor() {
    super('The Credential changed while it was being written; retry');
    this.name = 'CredentialConflictError';
  }
}

export class CredentialAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialAddressError';
  }
}

type CredentialRow = {
  id: string;
  version: number;
  key_version: string;
  wrapped_dek: Uint8Array;
  nonce: Uint8Array;
  auth_tag: Uint8Array;
  ciphertext: Uint8Array;
  updated_at: string;
};

const NAME_LIMIT = 128;

/** Audit keys that could carry secret material; they are replaced, never stored. */
const SECRET_METADATA_KEY =
  /value|secret|token|password|credential|ciphertext|wrapped|nonce|auth.?tag/iu;
const MAX_METADATA_STRING = 200;

/**
 * The audit boundary: a metadata field whose name looks secret is replaced
 * and long strings are truncated, so a caller cannot accidentally persist a
 * Credential value in the audit trail.
 *
 * Objects and arrays are walked too: a value nested under a harmless key is
 * still redacted by its own key, and a structure deeper than the limit is
 * dropped rather than passed through unread.
 */
export function redactAuditMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  return redactRecord(metadata, 0);
}

const MAX_METADATA_DEPTH = 8;

function redactRecord(metadata: Record<string, unknown>, depth: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => {
      if (SECRET_METADATA_KEY.test(key)) return [key, '[REDACTED]'];
      return [key, redactValue(value, depth)];
    }),
  );
}

function redactValue(value: unknown, depth: number): unknown {
  if (depth >= MAX_METADATA_DEPTH) return '[TRUNCATED]';
  if (typeof value === 'string') {
    return value.length > MAX_METADATA_STRING ? value.slice(0, MAX_METADATA_STRING) + '...' : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, depth + 1));
  return redactRecord(value as Record<string, unknown>, depth + 1);
}
const FIELD_LIMIT = 256;
const VALUE_LIMIT_BYTES = 16_384;

function assertAddress(address: CredentialAddress): void {
  for (const [name, value] of [
    ['workspaceId', address.workspaceId],
    ['provider', address.provider],
    ['account', address.account],
    ['capability', address.capability],
    ['field', address.field],
  ] as const) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new CredentialAddressError(`${name} must be a non-empty string`);
    }
  }
  for (const value of [address.provider, address.account, address.capability]) {
    if (value.length > NAME_LIMIT)
      throw new CredentialAddressError('Credential address is too long');
  }
  if (address.field.length > FIELD_LIMIT) {
    throw new CredentialAddressError('Credential address is too long');
  }
}

function contextOf(address: CredentialAddress, version: number): CredentialContext {
  return {
    workspaceId: address.workspaceId,
    provider: address.provider,
    account: address.account,
    capability: address.capability,
    field: address.field,
    version,
  };
}

function envelopeOf(row: CredentialRow): Envelope {
  return {
    keyVersion: row.key_version,
    wrappedDek: Buffer.from(row.wrapped_dek),
    nonce: Buffer.from(row.nonce),
    authTag: Buffer.from(row.auth_tag),
    ciphertext: Buffer.from(row.ciphertext),
  };
}

function metadataOf(address: CredentialAddress, row: CredentialRow): CredentialMetadata {
  return {
    id: row.id,
    provider: address.provider,
    account: address.account,
    capability: address.capability,
    field: address.field,
    version: row.version,
    keyVersion: row.key_version,
    updatedAt: row.updated_at,
  };
}

const COLUMNS = `id, version, key_version, wrapped_dek, nonce, auth_tag, ciphertext, updated_at::text AS updated_at`;

/**
 * Envelope-encrypted Credential storage with key versions and an audit trail.
 *
 * Every row is bound to its Workspace and address by the authenticated
 * context, and every operation runs inside the Workspace's row-level-security
 * transaction. A keyring that cannot unwrap a value makes the read throw:
 * there is deliberately no fallback to an empty or partial Credential.
 */
export class CredentialStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly keyring: Keyring,
  ) {}

  /** Creates or replaces one field. The version increments on every write. */
  async put(
    address: CredentialAddress,
    value: string,
    actor: AuditActor,
  ): Promise<CredentialMetadata> {
    assertAddress(address);
    if (typeof value !== 'string' || value === '') {
      throw new CredentialAddressError('A Credential value must be a non-empty string');
    }
    if (Buffer.byteLength(value, 'utf8') > VALUE_LIMIT_BYTES) {
      throw new CredentialAddressError('A Credential value is too large');
    }
    return await this.db.withWorkspace(address.workspaceId, async (db) => {
      const existing = await this.lock(db, address);
      const version = (existing?.version ?? 0) + 1;
      const envelope = await seal(value, contextOf(address, version), this.keyring);
      const row = existing
        ? await this.update(db, existing, version, envelope)
        : await this.insert(db, address, version, envelope);
      await this.audit(db, address, actor, existing ? 'credential.update' : 'credential.create', {
        fromVersion: existing?.version ?? null,
        toVersion: version,
        fromKeyVersion: existing?.key_version ?? null,
        toKeyVersion: envelope.keyVersion,
      });
      return metadataOf(address, row);
    });
  }

  /** The plaintext value, or undefined when the field does not exist. Throws on any key failure. */
  async read(address: CredentialAddress, actor: AuditActor): Promise<string | undefined> {
    assertAddress(address);
    const failure: {
      value?: { version: number; keyVersion: string; reason: string };
    } = {};
    try {
      return await this.db.withWorkspace(address.workspaceId, async (db) => {
        const rows = await db.query<CredentialRow>(
          `SELECT ${COLUMNS} FROM credentials
            WHERE workspace_id = $1 AND provider = $2 AND account = $3
              AND capability = $4 AND field = $5`,
          [
            address.workspaceId,
            address.provider,
            address.account,
            address.capability,
            address.field,
          ],
        );
        const row = rows[0];
        if (!row) return undefined;
        try {
          return await open(envelopeOf(row), contextOf(address, row.version), this.keyring);
        } catch (error) {
          // Fail closed and leave a trail: a key outage must be visible, and
          // the audit row names the version, never the value.
          failure.value = {
            version: row.version,
            keyVersion: row.key_version,
            reason: error instanceof Error ? error.name : 'unknown',
          };
          throw error;
        }
      });
    } catch (error) {
      if (failure.value) {
        const detail = failure.value;
        // The failed read rolled its transaction back, so the audit is its
        // own transaction; an audit failure must not mask the original error.
        try {
          await this.db.withWorkspace(address.workspaceId, async (db) => {
            await this.audit(db, address, actor, 'credential.read_failed', detail);
          });
        } catch {
          // The Credential error below is the one the caller must see.
        }
      }
      throw error;
    }
  }

  /** Re-encrypts one field under the active key version. */
  async rotate(address: CredentialAddress, actor: AuditActor): Promise<CredentialMetadata> {
    assertAddress(address);
    return await this.db.withWorkspace(address.workspaceId, async (db) => {
      const existing = await this.lock(db, address);
      if (!existing) throw new CredentialNotFoundError();
      const plaintext = await open(
        envelopeOf(existing),
        contextOf(address, existing.version),
        this.keyring,
      );
      const version = existing.version + 1;
      const envelope = await seal(plaintext, contextOf(address, version), this.keyring);
      const row = await this.update(db, existing, version, envelope);
      await this.audit(db, address, actor, 'credential.rotate', {
        fromVersion: existing.version,
        toVersion: version,
        fromKeyVersion: existing.key_version,
        toKeyVersion: envelope.keyVersion,
      });
      return metadataOf(address, row);
    });
  }

  /** Ciphertext-only copy that can be moved to another database and recovered. */
  async exportBackup(address: CredentialAddress): Promise<CredentialBackup | undefined> {
    assertAddress(address);
    return await this.db.withWorkspace(address.workspaceId, async (db) => {
      const rows = await db.query<CredentialRow>(
        `SELECT ${COLUMNS} FROM credentials
          WHERE workspace_id = $1 AND provider = $2 AND account = $3
            AND capability = $4 AND field = $5`,
        [address.workspaceId, address.provider, address.account, address.capability, address.field],
      );
      const row = rows[0];
      if (!row) return undefined;
      const envelope = envelopeOf(row);
      return {
        address,
        version: row.version,
        keyVersion: envelope.keyVersion,
        wrappedDek: envelope.wrappedDek,
        nonce: envelope.nonce,
        authTag: envelope.authTag,
        ciphertext: envelope.ciphertext,
      };
    });
  }

  /**
   * Restores a backup as a new version under the active key.
   *
   * The backup decrypts under its original address and version (the AAD), so
   * a ciphertext copied from another Workspace or field is rejected.
   */
  async recover(backup: CredentialBackup, actor: AuditActor): Promise<CredentialMetadata> {
    assertAddress(backup.address);
    const source: Envelope = {
      keyVersion: backup.keyVersion,
      wrappedDek: backup.wrappedDek,
      nonce: backup.nonce,
      authTag: backup.authTag,
      ciphertext: backup.ciphertext,
    };
    const plaintext = await open(source, contextOf(backup.address, backup.version), this.keyring);
    return await this.db.withWorkspace(backup.address.workspaceId, async (db) => {
      const existing = await this.lock(db, backup.address);
      const version = Math.max(existing?.version ?? 0, backup.version) + 1;
      const envelope = await seal(plaintext, contextOf(backup.address, version), this.keyring);
      const row = existing
        ? await this.update(db, existing, version, envelope)
        : await this.insert(db, backup.address, version, envelope);
      await this.audit(db, backup.address, actor, 'credential.recover', {
        fromVersion: backup.version,
        toVersion: version,
        fromKeyVersion: backup.keyVersion,
        toKeyVersion: envelope.keyVersion,
      });
      return metadataOf(backup.address, row);
    });
  }

  async delete(address: CredentialAddress, actor: AuditActor): Promise<boolean> {
    assertAddress(address);
    return await this.db.withWorkspace(address.workspaceId, async (db) => {
      const rows = await db.query<{ id: string }>(
        `DELETE FROM credentials
          WHERE workspace_id = $1 AND provider = $2 AND account = $3
            AND capability = $4 AND field = $5
          RETURNING id`,
        [address.workspaceId, address.provider, address.account, address.capability, address.field],
      );
      if (!rows[0]) return false;
      await this.audit(db, address, actor, 'credential.delete', {});
      return true;
    });
  }

  /** Metadata for every field of one Workspace: addresses and key versions, no values. */
  async list(workspaceId: string): Promise<CredentialMetadata[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<
        CredentialRow & {
          provider: string;
          account: string;
          capability: string;
          field: string;
        }
      >(
        `SELECT ${COLUMNS}, provider, account, capability, field FROM credentials
          WHERE workspace_id = $1
          ORDER BY provider, account, capability, field`,
        [workspaceId],
      );
      return rows.map((row) =>
        metadataOf(
          {
            workspaceId,
            provider: row.provider,
            account: row.account,
            capability: row.capability,
            field: row.field,
          },
          row,
        ),
      );
    });
  }

  private async lock(
    db: Queryable,
    address: CredentialAddress,
  ): Promise<CredentialRow | undefined> {
    const rows = await db.query<CredentialRow>(
      `SELECT ${COLUMNS} FROM credentials
        WHERE workspace_id = $1 AND provider = $2 AND account = $3
          AND capability = $4 AND field = $5
        FOR UPDATE`,
      [address.workspaceId, address.provider, address.account, address.capability, address.field],
    );
    return rows[0];
  }

  private async insert(
    db: Queryable,
    address: CredentialAddress,
    version: number,
    envelope: Envelope,
  ): Promise<CredentialRow> {
    const rows = await db.query<CredentialRow>(
      `INSERT INTO credentials
         (id, workspace_id, provider, account, capability, field, version, key_version,
          wrapped_dek, nonce, auth_tag, ciphertext)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING ${COLUMNS}`,
      [
        randomUUID(),
        address.workspaceId,
        address.provider,
        address.account,
        address.capability,
        address.field,
        version,
        envelope.keyVersion,
        envelope.wrappedDek,
        envelope.nonce,
        envelope.authTag,
        envelope.ciphertext,
      ],
    );
    return rows[0]!;
  }

  private async update(
    db: Queryable,
    existing: CredentialRow,
    version: number,
    envelope: Envelope,
  ): Promise<CredentialRow> {
    const rows = await db.query<CredentialRow>(
      `UPDATE credentials
          SET version = $1, key_version = $2, wrapped_dek = $3, nonce = $4,
              auth_tag = $5, ciphertext = $6, updated_at = now()
        WHERE id = $7 AND version = $8
        RETURNING ${COLUMNS}`,
      [
        version,
        envelope.keyVersion,
        envelope.wrappedDek,
        envelope.nonce,
        envelope.authTag,
        envelope.ciphertext,
        existing.id,
        existing.version,
      ],
    );
    if (!rows[0]) throw new CredentialConflictError();
    return rows[0];
  }

  private async audit(
    db: Queryable,
    address: CredentialAddress,
    actor: AuditActor,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await db.query(
      `INSERT INTO audit_events (workspace_id, actor_kind, actor_id, action, subject, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        address.workspaceId,
        actor.kind,
        actor.id,
        action,
        `${address.provider}/${address.account}/${address.capability}/${address.field}`,
        JSON.stringify(redactAuditMetadata(metadata)),
      ],
    );
  }
}
