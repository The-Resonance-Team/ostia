import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import type { AccessKeySummary, Capability, KeyAccountScope } from '@ostia/contracts';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import { dataFile } from '../data-dir';
import { getHostedState } from '../hosted-state';

export type KeyRecord = {
  key: AccessKeySummary;
  providerToken?: { accountId: string; tokenId: string };
  allowed?: (KeyAccountScope & { identity: string })[];
};

export function grantsAccount(
  entry: KeyRecord,
  credentials: CredentialAdapters,
  capability: Capability,
  { provider, account }: KeyAccountScope,
) {
  if (entry.key.type === 'gateway' && entry.key.allAccounts) return true;
  const id = credentials.accountIdentity(provider, account);
  const legacy = () =>
    createHash('sha256')
      .update(
        JSON.stringify([
          account,
          Object.entries(credentials.get(provider, capability, account)).sort(),
        ]),
      )
      .digest('hex');
  return (
    entry.allowed?.some(
      (scope) =>
        scope.provider === provider &&
        (scope.identity === id ||
          (/^[a-f0-9]{64}$/u.test(scope.identity) && scope.identity === legacy())),
    ) === true
  );
}

type StoredRow = { record: string; revokedAt: string | null };

@Injectable()
export class AccessKeyStore implements OnModuleDestroy {
  private db?: Database;

  private local() {
    if (this.db) return this.db;
    const path = dataFile('access-keys.sqlite');
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = new Database(path);
    db.exec(`CREATE TABLE IF NOT EXISTS access_keys (
      id TEXT PRIMARY KEY, digest TEXT UNIQUE, record TEXT NOT NULL,
      created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT
    )`);
    this.db = db;
    return db;
  }

  async insert(entry: KeyRecord, digest: string | null) {
    const { id, createdAt, expiresAt } = entry.key;
    const record = JSON.stringify(entry);
    const state = getHostedState();
    if (state) await state.call('accessKeyInsert', { id, digest, record, createdAt, expiresAt });
    else
      this.local().run('INSERT INTO access_keys VALUES (?, ?, ?, ?, ?, NULL)', [
        id,
        digest,
        record,
        createdAt,
        expiresAt,
      ]);
  }

  async list() {
    return (await this.listRecords()).map(({ key }) => key);
  }

  async listRecords() {
    const state = getHostedState();
    const rows = state
      ? await state.call<StoredRow[]>('accessKeyList')
      : this.local()
          .query<StoredRow, []>(
            'SELECT record, revoked_at AS revokedAt FROM access_keys ORDER BY created_at DESC',
          )
          .all();
    return rows
      .map(decode)
      .filter(
        ({ key }) =>
          key.type === 'r2' ||
          (key.type === 'gateway' &&
            key.flowId &&
            (key.operation === 'search' || key.operation === 'documentation')),
      );
  }

  async get(id: string) {
    const state = getHostedState();
    const row = state
      ? await state.call<StoredRow | null>('accessKeyGet', { id })
      : this.local()
          .query<StoredRow, [string]>(
            'SELECT record, revoked_at AS revokedAt FROM access_keys WHERE id = ?',
          )
          .get(id);
    return row ? decode(row) : null;
  }

  async authenticate(digest: string, now: string) {
    const state = getHostedState();
    const row = state
      ? await state.call<StoredRow | null>('accessKeyAuthenticate', { digest, now })
      : this.local()
          .query<
            StoredRow,
            [string, string]
          >(`SELECT record, revoked_at AS revokedAt FROM access_keys
        WHERE digest = ? AND revoked_at IS NULL AND expires_at > ?`)
          .get(digest, now);
    return row ? decode(row) : null;
  }

  async revoke(id: string) {
    const now = new Date().toISOString();
    const state = getHostedState();
    if (state) await state.call('accessKeyRevoke', { id, now });
    else
      this.local().run(
        'UPDATE access_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        [now, id],
      );
  }

  onModuleDestroy() {
    this.db?.close();
  }
}

function decode(row: StoredRow): KeyRecord {
  const entry = JSON.parse(row.record) as KeyRecord;
  return { ...entry, key: { ...entry.key, revokedAt: row.revokedAt } };
}
