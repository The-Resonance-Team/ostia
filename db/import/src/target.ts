import { SQL } from 'bun';
import { open, seal, type CredentialContext, type Envelope } from '@ostia/credentials';
import type { Keyring } from '@ostia/credentials';
import { canonicalJson, deterministicUuid } from './format';
import type { TargetIntent } from './types';

/** The small query surface a target write needs; a transaction provides one. */
export type Queryable = {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
};

/** The PostgreSQL handle of the import, with tenant-scoped transactions. */
export type ImportDatabase = Queryable & {
  transaction<T>(run: (db: Queryable) => Promise<T>): Promise<T>;
  withWorkspace<T>(workspaceId: string, run: (db: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export class PostgresImportDatabase implements ImportDatabase {
  private readonly sql: SQL;

  constructor(url: string) {
    this.sql = new SQL(url);
  }

  async query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.sql.unsafe(text, params as never[])) as T[];
  }

  async transaction<T>(run: (db: Queryable) => Promise<T>): Promise<T> {
    return (await this.sql.begin(async (transaction) => {
      const db: Queryable = {
        query: async <R = Record<string, unknown>>(text: string, params: unknown[] = []) =>
          (await transaction.unsafe(text, params as never[])) as R[],
      };
      return await run(db);
    })) as T;
  }

  async withWorkspace<T>(workspaceId: string, run: (db: Queryable) => Promise<T>): Promise<T> {
    return await this.transaction(async (db) => {
      await db.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
      return await run(db);
    });
  }

  async close(): Promise<void> {
    await this.sql.close();
  }
}

/** A write the mapping proposed but the target already holds differently. */
export class TargetConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetConflictError';
  }
}

export type AppliedTarget = { kind: string; id: string };

export type TargetSource = { unit: string; key: string; digest: string };

/**
 * Applies mapped intents to the target Workspace.
 *
 * Every method is idempotent by identity: a deterministic UUID, a natural
 * unique key, or an explicit comparison before writing. A second run of the
 * same snapshot therefore cannot duplicate a row, and a row that already
 * exists with different content is a TargetConflict for the review queue
 * instead of a silent overwrite.
 */
export class ImportTarget {
  constructor(
    private readonly db: Queryable,
    private readonly keyring: Keyring,
    private readonly workspaceId: string,
  ) {}

  async apply(intent: TargetIntent, source: TargetSource): Promise<AppliedTarget> {
    switch (intent.kind) {
      case 'account':
        return await this.account(intent);
      case 'credential':
        return await this.credential(intent, source);
      case 'quota-counter':
        return await this.quotaCounter(intent);
      case 'quota-snapshot':
        return await this.quotaSnapshot(intent);
      case 'preference':
        return await this.preference(intent);
      case 'audit':
        return await this.audit(intent, source);
      case 'gateway-key':
        return await this.gatewayKey(intent);
      case 'r2-key':
        return await this.r2Key(intent);
    }
  }

  private async account(
    intent: Extract<TargetIntent, { kind: 'account' }>,
  ): Promise<AppliedTarget> {
    // A source ID names exactly one Account: if it is already bound to another
    // label this is a conflict for review, not a unique-violation quarantine.
    const bound = await this.db.query<{ account: string }>(
      'SELECT account FROM account_identities WHERE workspace_id = $1 AND provider = $2 AND external_id = $3',
      [this.workspaceId, intent.provider, intent.externalId],
    );
    if (bound[0] && bound[0].account !== intent.account) {
      throw new TargetConflictError(
        'Source id ' +
          intent.externalId +
          ' of ' +
          intent.provider +
          ' is already bound to Account ' +
          bound[0].account,
      );
    }
    await this.db.query(
      `INSERT INTO account_identities (workspace_id, provider, account, external_id, source)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, provider, account) DO NOTHING`,
      [this.workspaceId, intent.provider, intent.account, intent.externalId, intent.source],
    );
    const identity = await this.db.query<{ external_id: string }>(
      'SELECT external_id FROM account_identities WHERE workspace_id = $1 AND provider = $2 AND account = $3',
      [this.workspaceId, intent.provider, intent.account],
    );
    if (identity[0]?.external_id !== intent.externalId) {
      throw new TargetConflictError(
        'Account ' +
          intent.provider +
          '/' +
          intent.account +
          ' is already bound to another source id',
      );
    }
    await this.db.query(
      `INSERT INTO account_metadata (workspace_id, provider, account, note, email)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, provider, account) DO UPDATE
         SET note = COALESCE(EXCLUDED.note, account_metadata.note),
             email = COALESCE(EXCLUDED.email, account_metadata.email),
             updated_at = now()`,
      [this.workspaceId, intent.provider, intent.account, intent.note, intent.email],
    );
    return { kind: 'account', id: intent.provider + '/' + intent.account };
  }

  private async credential(
    intent: Extract<TargetIntent, { kind: 'credential' }>,
    source: TargetSource,
  ): Promise<AppliedTarget> {
    const address = {
      workspaceId: this.workspaceId,
      provider: intent.provider,
      account: intent.account,
      capability: intent.capability,
      field: intent.field,
    };
    const existing = await this.db.query<{
      id: string;
      version: number;
      key_version: string;
      wrapped_dek: Uint8Array;
      nonce: Uint8Array;
      auth_tag: Uint8Array;
      ciphertext: Uint8Array;
    }>(
      `SELECT id, version, key_version, wrapped_dek, nonce, auth_tag, ciphertext
         FROM credentials
        WHERE workspace_id = $1 AND provider = $2 AND account = $3 AND capability = $4 AND field = $5`,
      [address.workspaceId, address.provider, address.account, address.capability, address.field],
    );
    const row = existing[0];
    if (row) {
      const envelope: Envelope = {
        keyVersion: row.key_version,
        wrappedDek: Buffer.from(row.wrapped_dek),
        nonce: Buffer.from(row.nonce),
        authTag: Buffer.from(row.auth_tag),
        ciphertext: Buffer.from(row.ciphertext),
      };
      const plaintext = await open(envelope, contextOf(address, row.version), this.keyring);
      if (plaintext !== intent.plaintext) {
        throw new TargetConflictError(
          'Credential ' +
            intent.provider +
            '/' +
            intent.account +
            '/' +
            intent.capability +
            '/' +
            intent.field +
            ' already holds a different value',
        );
      }
      return { kind: 'credential', id: row.id };
    }
    const envelope = await seal(intent.plaintext, contextOf(address, 1), this.keyring);
    const inserted = await this.db.query<{ id: string }>(
      `INSERT INTO credentials
         (id, workspace_id, provider, account, capability, field, version, key_version,
          wrapped_dek, nonce, auth_tag, ciphertext)
       VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        deterministicUuid(this.workspaceId, source.unit, source.key, 'credential'),
        address.workspaceId,
        address.provider,
        address.account,
        address.capability,
        address.field,
        envelope.keyVersion,
        envelope.wrappedDek,
        envelope.nonce,
        envelope.authTag,
        envelope.ciphertext,
      ],
    );
    await this.audit(
      {
        kind: 'audit',
        actorKind: 'system',
        actorId: 'hub-import',
        action: 'credential.import',
        subject: [intent.provider, intent.account, intent.capability, intent.field].join('/'),
        metadata: {
          sourceUnit: source.unit,
          sourceKey: source.key,
          sourceDigest: source.digest,
          fromKeyVersion: intent.fromKeyVersion,
          toKeyVersion: envelope.keyVersion,
        },
      },
      source,
    );
    return { kind: 'credential', id: inserted[0]!.id };
  }

  private async quotaCounter(
    intent: Extract<TargetIntent, { kind: 'quota-counter' }>,
  ): Promise<AppliedTarget> {
    const rows = await this.db.query<{ id: string }>(
      `INSERT INTO quota_counters
         (id, workspace_id, scope, metric, window_key, unit, capacity, used)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (workspace_id, scope, metric, window_key) DO UPDATE
         SET capacity = GREATEST(quota_counters.capacity, EXCLUDED.capacity),
             used = GREATEST(quota_counters.used, EXCLUDED.used),
             updated_at = now()
       RETURNING id`,
      [
        deterministicUuid(
          this.workspaceId,
          'quota-counter',
          intent.scope,
          intent.metric,
          intent.windowKey,
        ),
        this.workspaceId,
        intent.scope,
        intent.metric,
        intent.windowKey,
        intent.unit,
        intent.capacity,
        intent.used,
      ],
    );
    return { kind: 'quota-counter', id: rows[0]!.id };
  }

  private async quotaSnapshot(
    intent: Extract<TargetIntent, { kind: 'quota-snapshot' }>,
  ): Promise<AppliedTarget> {
    const id = deterministicUuid(
      this.workspaceId,
      'quota-snapshot',
      intent.scope,
      intent.metric,
      intent.windowKey,
      intent.revision,
    );
    await this.db.query(
      `INSERT INTO quota_snapshots
         (id, workspace_id, scope, metric, window_key, window_spec, unit, capacity, used,
          observed_at, expires_at, source, revision)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (workspace_id, scope, metric, window_key, revision) DO NOTHING`,
      [
        id,
        this.workspaceId,
        intent.scope,
        intent.metric,
        intent.windowKey,
        intent.windowSpec,
        intent.unit,
        intent.capacity,
        intent.used,
        intent.observedAt,
        intent.expiresAt,
        intent.source,
        intent.revision,
      ],
    );
    return { kind: 'quota-snapshot', id };
  }

  private async preference(
    intent: Extract<TargetIntent, { kind: 'preference' }>,
  ): Promise<AppliedTarget> {
    await this.db.query(
      `INSERT INTO control_preferences (workspace_id, name, value)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (workspace_id, name) DO NOTHING`,
      [this.workspaceId, intent.name, intent.value],
    );
    const existing = await this.db.query<{ value: unknown }>(
      'SELECT value FROM control_preferences WHERE workspace_id = $1 AND name = $2',
      [this.workspaceId, intent.name],
    );
    if (existing[0] && canonicalJson(existing[0].value) !== canonicalJson(intent.value)) {
      throw new TargetConflictError(
        'Preference ' + intent.name + ' already holds a different value',
      );
    }
    return { kind: 'preference', id: intent.name };
  }

  private async audit(
    intent: Extract<TargetIntent, { kind: 'audit' }>,
    source: TargetSource,
  ): Promise<AppliedTarget> {
    const eventKey = 'import:' + this.workspaceId + ':' + source.unit + ':' + source.key;
    await this.db.query(
      `INSERT INTO audit_events
         (workspace_id, event_key, actor_kind, actor_id, action, subject, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, COALESCE($8::timestamptz, now()))
       ON CONFLICT (event_key) DO NOTHING`,
      [
        this.workspaceId,
        eventKey,
        intent.actorKind,
        intent.actorId,
        intent.action,
        intent.subject,
        intent.metadata,
        intent.createdAt ?? null,
      ],
    );
    return { kind: 'audit-event', id: eventKey };
  }

  private async gatewayKey(
    intent: Extract<TargetIntent, { kind: 'gateway-key' }>,
  ): Promise<AppliedTarget> {
    const id = deterministicUuid(this.workspaceId, 'gateway-key', intent.keyHash);
    await this.db.query(
      `INSERT INTO gateway_keys (id, workspace_id, key_hash, label, scopes, created_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING`,
      [
        id,
        this.workspaceId,
        intent.keyHash,
        intent.label,
        intent.scopes,
        intent.createdAt,
        intent.revokedAt,
      ],
    );
    const rows = await this.db.query<{ id: string }>(
      'SELECT id FROM gateway_keys WHERE workspace_id = $1 AND key_hash = $2',
      [this.workspaceId, intent.keyHash],
    );
    if (rows[0]?.id !== id)
      throw new TargetConflictError('The gateway key digest is already stored');
    return { kind: 'gateway-key', id };
  }

  private async r2Key(intent: Extract<TargetIntent, { kind: 'r2-key' }>): Promise<AppliedTarget> {
    const id = deterministicUuid(this.workspaceId, 'r2-key', intent.accessKeyId, intent.account);
    await this.db.query(
      `INSERT INTO cloudflare_r2_keys
         (id, workspace_id, account, account_id, bucket, jurisdiction, permission, label,
          expires_at, access_key_id, endpoint, created_at, revoked_at, issuer, key_version,
          actor_kind, actor_id, pending_token)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'cloudflare', 1,
               'system', 'hub-control', $14::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        id,
        this.workspaceId,
        intent.account,
        intent.accountId,
        intent.bucket,
        intent.jurisdiction,
        intent.permission,
        intent.label,
        intent.expiresAt,
        intent.accessKeyId,
        intent.endpoint,
        intent.createdAt,
        intent.revokedAt,
        intent.pendingToken,
      ],
    );
    const rows = await this.db.query<{ id: string }>(
      'SELECT id FROM cloudflare_r2_keys WHERE workspace_id = $1 AND id = $2',
      [this.workspaceId, id],
    );
    if (!rows[0]) throw new TargetConflictError('The native key record could not be stored');
    return { kind: 'r2-key', id };
  }
}

function contextOf(
  address: {
    workspaceId: string;
    provider: string;
    account: string;
    capability: string;
    field: string;
  },
  version: number,
): CredentialContext {
  return {
    workspaceId: address.workspaceId,
    provider: address.provider,
    account: address.account,
    capability: address.capability,
    field: address.field,
    version,
  };
}
