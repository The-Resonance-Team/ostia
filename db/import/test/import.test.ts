import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '@ostia/worker/export';
import { deterministicUuid, canonicalJson } from '../src/format';
import { bindProviderAccount, createIdentityMap } from '../src/identity';
import { mapRecord, redactLegacy, type MappingContext } from '../src/mapping';
import { openSnapshot } from '../src/snapshot';
import type { SourceRecord } from '../src/types';
import { EXPORT_PASSPHRASE, HUB_STATE_KEY, makeExport, tamperUnit } from './support/source';

let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'ostia-import-unit-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function context(): MappingContext {
  const identities = createIdentityMap();
  bindProviderAccount(identities, {
    provider: 'cloudflare',
    id: '00000000-0000-4000-8000-00000000000a',
    label: 'fixture-account',
    note: null,
    email: 'fixture@example.com',
  });
  bindProviderAccount(identities, {
    provider: 'resend',
    id: 'default',
    label: 'default',
    note: null,
    email: null,
  });
  return {
    options: {
      workspaceId: '11111111-1111-4111-8111-111111111111',
      credentials: 'import',
      hubStateKey: HUB_STATE_KEY,
      now: () => new Date('2026-12-18T00:00:00.000Z'),
    },
    identities,
    quotaLimits: new Map([['cloudflare:notifications:00000000-0000-4000-8000-00000000000a', 100]]),
  };
}

function record(unit: string, key: string, value: unknown): SourceRecord {
  return { unit, key, digest: sha256Hex(canonicalJson(value)), value };
}

describe('Wave 7.2 snapshot verification', () => {
  test('opens a real export and verifies every partition', async () => {
    const directory = join(root, 'open');
    await makeExport(directory);
    const snapshot = await openSnapshot({
      exportDir: join(directory, 'export'),
      passphrase: EXPORT_PASSPHRASE,
      workDir: join(directory, 'work'),
    });
    expect(snapshot.failures).toEqual([]);
    expect(snapshot.units.length).toBe(snapshot.manifest.units.length);
    for (const unit of snapshot.units) {
      expect(unit.path).toBeDefined();
      expect(existsSync(unit.path as string)).toBe(true);
    }
  });

  test('a wrong passphrase is refused and leaves no plaintext', async () => {
    const directory = join(root, 'wrong-key');
    await makeExport(directory);
    const workDir = join(directory, 'work');
    await expect(
      openSnapshot({
        exportDir: join(directory, 'export'),
        passphrase: 'wrong-export-key-not-a-secret',
        workDir,
      }),
    ).rejects.toThrow(/did not decrypt/u);
    expect(existsSync(join(workDir, 'bundle.jsonl'))).toBe(false);
    expect(existsSync(join(workDir, 'bundle.jsonl.tmp'))).toBe(false);
  });

  test('an expired snapshot is refused', async () => {
    const directory = join(root, 'expired');
    const exported = await makeExport(directory);
    await expect(
      openSnapshot({
        exportDir: join(directory, 'export'),
        passphrase: EXPORT_PASSPHRASE,
        workDir: join(directory, 'work'),
        now: () => new Date(Date.parse(exported.manifest.ttl.expiresAt) + 1),
      }),
    ).rejects.toThrow(/expired/u);
  });

  test('a rejected snapshot leaves no decrypted bundle or parts behind', async () => {
    const directory = join(root, 'rejected');
    await makeExport(directory);
    const exportDir = join(directory, 'export');
    const manifestPath = join(exportDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      units: { checksum: string }[];
    };
    manifest.units[0]!.checksum = 'sha256:' + '0'.repeat(64);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const workDir = join(directory, 'work');
    await expect(
      openSnapshot({ exportDir, passphrase: EXPORT_PASSPHRASE, workDir }),
    ).rejects.toThrow(/disagree/u);
    expect(existsSync(join(workDir, 'bundle.jsonl'))).toBe(false);
    expect(existsSync(join(workDir, 'bundle.jsonl.tmp'))).toBe(false);
    expect(existsSync(join(workDir, 'parts'))).toBe(false);
  });

  test('a tampered partition is quarantined, never half-read', async () => {
    const directory = join(root, 'tampered');
    await makeExport(directory);
    const exportDir = join(directory, 'export');
    await tamperUnit(exportDir, 'd1:credentials', join(directory, 'tamper'));
    const snapshot = await openSnapshot({
      exportDir,
      passphrase: EXPORT_PASSPHRASE,
      workDir: join(directory, 'work'),
    });
    expect(snapshot.failures).toHaveLength(1);
    expect(snapshot.failures[0]?.unit).toBe('d1:credentials');
    expect(snapshot.failures[0]?.reason).toBe('partition-checksum-mismatch');
    expect(snapshot.units.some((unit) => unit.entry.id === 'd1:credentials')).toBe(false);
  });
});

describe('Wave 7.2 mapping', () => {
  test('a legacy default Account goes to review, not into the target', () => {
    const actions = mapRecord(
      record('d1:provider_accounts', 'resend/default', {
        provider: 'resend',
        id: 'default',
        label: 'default',
        note: null,
        email: null,
      }),
      context(),
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]?.kind).toBe('review');
    if (actions[0]?.kind === 'review') expect(actions[0].reason).toBe('legacy-default-account');
  });

  test('a Credential with an unknown parent Account is reviewed, not crashed', () => {
    const actions = mapRecord(
      record('d1:credentials', 'cloudflare/ghost/notifications/cloudflareApiToken', {
        provider: 'cloudflare',
        account_id: 'ghost',
        capability: 'notifications',
        field: 'cloudflareApiToken',
        ciphertext: 'v2.fixture.not-a-real-envelope',
      }),
      context(),
    );
    expect(actions[0]?.kind).toBe('review');
    if (actions[0]?.kind === 'review') expect(actions[0].reason).toBe('missing-parent-account');
  });

  test('an unverifiable Credential becomes a reconnect with no value in the candidate', () => {
    const actions = mapRecord(
      record(
        'd1:credentials',
        'cloudflare/00000000-0000-4000-8000-00000000000a/notifications/cloudflareApiToken',
        {
          provider: 'cloudflare',
          account_id: '00000000-0000-4000-8000-00000000000a',
          capability: 'notifications',
          field: 'cloudflareApiToken',
          ciphertext: 'v2.fixture.not-a-real-envelope',
        },
      ),
      context(),
    );
    expect(actions[0]?.kind).toBe('reconnect');
    if (actions[0]?.kind === 'reconnect') {
      expect(actions[0].reason).toBe('credential-unverifiable');
      expect(JSON.stringify(actions[0].candidate)).not.toContain('v2.fixture');
    }
  });

  test('an MCP authorization is a re-consent, never an imported grant', () => {
    const actions = mapRecord(
      record('d1:control_records', 'mcp-authorizations/abc', {
        collection: 'mcp-authorizations',
        key: 'abc',
        version: 0,
        changed_at: 1,
        value: JSON.stringify({ id: 'abc', clientId: 'client', services: [] }),
      }),
      context(),
    );
    expect(actions[0]?.kind).toBe('reconnect');
    if (actions[0]?.kind === 'reconnect') {
      expect(actions[0].reason).toBe('mcp-authorization-needs-consent');
    }
  });

  test('a gateway key is imported retired, keeping its digest', () => {
    const actions = mapRecord(
      record('d1:access_keys', 'fixture-key-id', {
        id: 'fixture-key-id',
        digest: 'f'.repeat(64),
        record: JSON.stringify({
          key: {
            id: 'fixture-key-id',
            label: 'Fixture key',
            type: 'gateway',
            operation: 'search',
            catalogId: 'firecrawl.search.balanced-control',
            accounts: [],
            allAccounts: true,
            createdAt: '2026-12-16T00:00:00.000Z',
            expiresAt: '2027-12-17T00:00:00.000Z',
            revokedAt: null,
          },
        }),
        created_at: '2026-12-16T00:00:00.000Z',
        expires_at: '2027-12-17T00:00:00.000Z',
        revoked_at: null,
      }),
      context(),
    );
    expect(actions[0]?.kind).toBe('apply');
    if (actions[0]?.kind === 'apply') {
      const intent = actions[0].intents[0];
      expect(intent?.kind).toBe('gateway-key');
      if (intent?.kind === 'gateway-key') {
        expect(intent.keyHash).toBe('f'.repeat(64));
        expect(intent.revokedAt).toBe('2026-12-18T00:00:00.000Z');
        expect(intent.scopes).toContain('hub:imported=retired');
      }
    }
  });

  test('review candidates redact secret-looking fields', () => {
    const redacted = redactLegacy({
      provider: 'cloudflare',
      apiToken: 'fixture-cloudflare-token',
      nested: { privateKey: 'fixture-private-key', region: 'ap-southeast-1' },
    }) as Record<string, unknown>;
    expect(redacted.apiToken).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).privateKey).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).region).toBe('ap-southeast-1');
  });

  test('deterministic ids are stable and distinct per source record', () => {
    const a = deterministicUuid('workspace', 'd1:credentials', 'cloudflare/default/storage/token');
    const b = deterministicUuid('workspace', 'd1:credentials', 'cloudflare/default/storage/token');
    const c = deterministicUuid('workspace', 'd1:credentials', 'cloudflare/default/storage/other');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u);
  });
});
