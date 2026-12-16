import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../src/platform/credentials/credential-store';
import { CredentialDecryptionError } from '../../src/platform/credentials/envelope';
import {
  EnvKeyring,
  KeyUnavailableError,
  type Keyring,
} from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import type { AuditActor } from '../../src/platform/identity/principal';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

function address(overrides: Partial<CredentialAddress> = {}): CredentialAddress {
  return {
    workspaceId: WORKSPACE_A,
    provider: 'cloudflare',
    account: 'default',
    capability: 'storage',
    field: 'apiToken',
    ...overrides,
  };
}

describe.skipIf(!url)('Credential store against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let keys: Map<string, Buffer>;
  let storeV1: CredentialStore;
  let storeV2: CredentialStore;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    keys = new Map([
      ['v1', randomBytes(32)],
      ['v2', randomBytes(32)],
    ]);
    storeV1 = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', keys.get('v1')!]]), 'v1'),
    );
    storeV2 = new CredentialStore(database, new EnvKeyring(keys, 'v2'));
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('writes, reads and lists metadata without the value', async () => {
    const written = await storeV1.put(address(), 'fake-super-secret-token', ACTOR);
    expect(written.version).toBe(1);
    expect(written.keyVersion).toBe('v1');
    expect(await storeV1.read(address(), ACTOR)).toBe('fake-super-secret-token');

    const listed = await storeV1.list(WORKSPACE_A);
    const entry = listed.find((row) => row.field === 'apiToken');
    expect(entry).toMatchObject({ provider: 'cloudflare', account: 'default', version: 1 });
    expect(JSON.stringify(listed)).not.toContain('fake-super-secret-token');

    const updated = await storeV1.put(address(), 'fake-second-secret', ACTOR);
    expect(updated.version).toBe(2);
    expect(await storeV1.read(address(), ACTOR)).toBe('fake-second-secret');
  });

  test('rotates to the active key version and fails closed for an old keyring', async () => {
    const rotated = await storeV2.rotate(address(), ACTOR);
    expect(rotated.keyVersion).toBe('v2');
    expect(await storeV2.read(address(), ACTOR)).toBe('fake-second-secret');
    await expect(storeV1.read(address(), ACTOR)).rejects.toThrow(CredentialDecryptionError);

    const events = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `SELECT action, actor_kind, actor_id, metadata FROM audit_events
          WHERE workspace_id = $1 AND action = 'credential.rotate'
          ORDER BY id DESC LIMIT 1`,
        [WORKSPACE_A],
      ),
    );
    const metadata =
      typeof events[0].metadata === 'string' ? JSON.parse(events[0].metadata) : events[0].metadata;
    expect(metadata).toMatchObject({ fromKeyVersion: 'v1', toKeyVersion: 'v2' });
    expect(JSON.stringify(metadata)).not.toContain('fake-second-secret');
    expect(events[0]).toMatchObject({ actor_kind: ACTOR.kind, actor_id: ACTOR.id });
  });

  test('a missing key version fails closed and is audited', async () => {
    const writer = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v7', randomBytes(32)]]), 'v7'),
    );
    await writer.put(address({ field: 'isolatedField' }), 'fake-isolated-secret', ACTOR);

    const reader = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v8', randomBytes(32)]]), 'v8'),
    );
    await expect(reader.read(address({ field: 'isolatedField' }), ACTOR)).rejects.toThrow(
      CredentialDecryptionError,
    );
    const audited = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `SELECT count(*)::int AS count FROM audit_events
          WHERE workspace_id = $1 AND action = 'credential.read_failed'
            AND subject LIKE '%isolatedField'`,
        [WORKSPACE_A],
      ),
    );
    expect(audited[0].count).toBe(1);
  });

  test('a tampered ciphertext fails closed', async () => {
    const ring = new EnvKeyring(new Map([['v9', randomBytes(32)]]), 'v9');
    const writer = new CredentialStore(database, ring);
    await writer.put(address({ field: 'tamperedField' }), 'fake-tamper-me', ACTOR);
    await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `UPDATE credentials SET ciphertext = decode('00', 'hex') WHERE field = 'tamperedField'`,
      ),
    );
    await expect(writer.read(address({ field: 'tamperedField' }), ACTOR)).rejects.toThrow(
      CredentialDecryptionError,
    );
  });

  test('a KMS failure on write leaves no row behind', async () => {
    const failing: Keyring = {
      activeKeyVersion: () => 'v1',
      wrap: async () => {
        throw new KeyUnavailableError('KMS is down');
      },
      unwrap: async () => {
        throw new KeyUnavailableError('KMS is down');
      },
    };
    const failingStore = new CredentialStore(database, failing);
    await expect(
      failingStore.put(address({ field: 'neverStored' }), 'fake-value', ACTOR),
    ).rejects.toThrow(KeyUnavailableError);
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `SELECT count(*)::int AS count FROM credentials
          WHERE workspace_id = $1 AND field = 'neverStored'`,
        [WORKSPACE_A],
      ),
    );
    expect(rows[0].count).toBe(0);
  });

  test('exports a ciphertext backup and recovers it under the active key', async () => {
    const backup = await storeV2.exportBackup(address());
    expect(backup).toBeDefined();
    expect(JSON.stringify(backup)).not.toContain('fake-second-secret');
    await storeV2.delete(address(), ACTOR);
    expect(await storeV2.read(address(), ACTOR)).toBeUndefined();

    const recovered = await storeV2.recover(backup!, ACTOR);
    expect(recovered.keyVersion).toBe('v2');
    expect(await storeV2.read(address(), ACTOR)).toBe('fake-second-secret');

    const events = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `SELECT actor_kind, actor_id, metadata FROM audit_events
          WHERE workspace_id = $1 AND action = 'credential.recover'
          ORDER BY id DESC LIMIT 1`,
        [WORKSPACE_A],
      ),
    );
    const metadata =
      typeof events[0].metadata === 'string' ? JSON.parse(events[0].metadata) : events[0].metadata;
    expect(events[0]).toMatchObject({ actor_kind: ACTOR.kind, actor_id: ACTOR.id });
    expect(metadata).toMatchObject({ fromVersion: backup!.version, toKeyVersion: 'v2' });
    expect(JSON.stringify(metadata)).not.toContain('fake-second-secret');
  });

  test('the same address in two Workspaces stays separate', async () => {
    await storeV2.put(address({ workspaceId: WORKSPACE_B }), 'fake-beta-secret', ACTOR);
    expect(await storeV2.read(address({ workspaceId: WORKSPACE_A }), ACTOR)).toBe(
      'fake-second-secret',
    );
    expect(await storeV2.read(address({ workspaceId: WORKSPACE_B }), ACTOR)).toBe(
      'fake-beta-secret',
    );

    await db.createAppRole();
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [WORKSPACE_A]);
      const rows = await tx.unsafe('SELECT workspace_id, field FROM credentials');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row: { workspace_id: string }) => row.workspace_id === WORKSPACE_A)).toBe(
        true,
      );
      const beta = await tx.unsafe('SELECT * FROM credentials WHERE workspace_id = $1', [
        WORKSPACE_B,
      ]);
      expect(beta).toEqual([]);
    });
  });

  test('a ciphertext moved to another Workspace fails authentication', async () => {
    // The owner is subject to row-level security, so the copy is two
    // Workspace-scoped reads/writes, exactly like a database-level move.
    const [source] = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{
        version: number;
        key_version: string;
        wrapped_dek: Uint8Array;
        nonce: Uint8Array;
        auth_tag: Uint8Array;
        ciphertext: Uint8Array;
      }>(
        `SELECT version, key_version, wrapped_dek, nonce, auth_tag, ciphertext
           FROM credentials WHERE workspace_id = $1 AND field = 'apiToken'`,
        [WORKSPACE_A],
      ),
    );
    await db.withWorkspace(WORKSPACE_B, (tenant) =>
      tenant.unsafe(
        `UPDATE credentials
            SET version = $1, key_version = $2, wrapped_dek = $3, nonce = $4,
                auth_tag = $5, ciphertext = $6
          WHERE workspace_id = $7 AND field = 'apiToken'`,
        [
          source.version,
          source.key_version,
          source.wrapped_dek,
          source.nonce,
          source.auth_tag,
          source.ciphertext,
          WORKSPACE_B,
        ],
      ),
    );
    await expect(storeV2.read(address({ workspaceId: WORKSPACE_B }), ACTOR)).rejects.toThrow(
      CredentialDecryptionError,
    );
  });
});
