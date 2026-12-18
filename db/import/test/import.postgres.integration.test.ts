import { SQL } from 'bun';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvKeyring } from '@ostia/credentials';
import { runImport, type ImportOptions } from '../src/import';
import { ImportTarget, TargetConflictError } from '../src/target';
import {
  EXPORT_PASSPHRASE,
  HUB_MASTER_KEY,
  HUB_STATE_KEY,
  encryptHostedField,
  makeExport,
  tamperUnit,
} from './support/source';

const baseUrl = process.env.TEST_DATABASE_URL;

// The CI integration lane supplies a throwaway PostgreSQL service; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!baseUrl)('Wave 7.2 import against PostgreSQL', () => {
  const opened: { sql: SQL; name: string }[] = [];

  // Dropping nine throwaway databases is slower than the default hook budget on
  // a busy CI runner, so give cleanup room and drop them in parallel.
  afterAll(async () => {
    await Promise.all(
      opened.map(async ({ sql, name }) => {
        await sql.close();
        const admin = new SQL(baseUrl as string, { max: 2 });
        await admin.unsafe('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)');
        await admin.close();
      }),
    );
  }, 30_000);

  async function database(): Promise<{ url: string; sql: SQL }> {
    const name = 'ostia_import_' + process.pid + '_' + Math.random().toString(36).slice(2, 10);
    // A small pool per test database: nine tests keep their handles open until
    // the end, and the default pool would exhaust PostgreSQL's connection slots.
    const admin = new SQL(baseUrl as string, { max: 2 });
    await admin.unsafe('CREATE DATABASE "' + name + '"');
    await admin.close();
    const url = new URL(baseUrl as string);
    url.pathname = '/' + name;
    const sql = new SQL(url.toString(), { max: 2 });
    const directory = join(import.meta.dir, '../../../db/migrations');
    for (const file of readdirSync(directory)
      .filter((entry) => entry.endsWith('.sql'))
      .sort()) {
      await sql.unsafe(readFileSync(join(directory, file), 'utf8'));
    }
    opened.push({ sql, name });
    return { url: url.toString(), sql };
  }

  function directory(): string {
    return mkdtempSync(join(tmpdir(), 'ostia-import-pg-'));
  }

  let workCounter = 0;
  function options(
    exportDir: string,
    databaseUrl: string,
    overrides: Partial<ImportOptions> = {},
  ): ImportOptions {
    workCounter += 1;
    return {
      exportDir,
      databaseUrl,
      workspaceSlug: 'fixture-workspace',
      workspaceName: 'Fixture Workspace',
      baseDomain: 'ostia.test',
      workDir: join(exportDir, '..', 'work-' + workCounter),
      passphrase: EXPORT_PASSPHRASE,
      keyring: new EnvKeyring(new Map([['v1', Buffer.alloc(32, 3)]]), 'v1'),
      env: {
        OSTIA_IMPORT_HUB_STATE_KEY: HUB_STATE_KEY,
        OSTIA_IMPORT_HUB_MASTER_KEY: HUB_MASTER_KEY,
      },
      now: () => new Date('2026-12-16T12:00:00.000Z'),
      ...overrides,
    };
  }

  /**
   * Runs a query with the test Workspace's tenant context, the only way the
   * row-level-security policies on the import tables return rows.
   */
  async function tenantQuery<T>(sql: SQL, text: string, params: unknown[] = []): Promise<T[]> {
    return (await sql.begin(async (tx) => {
      const workspace = (await tx.unsafe(
        "SELECT id FROM workspaces WHERE slug = 'fixture-workspace'",
      )) as {
        id: string;
      }[];
      if (workspace[0]) {
        await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspace[0].id]);
      }
      return (await tx.unsafe(text, params as never[])) as T[];
    })) as T[];
  }

  async function counts(sql: SQL) {
    const one = async (text: string) =>
      Number((await tenantQuery<{ count: string }>(sql, text))[0]?.count ?? 0);
    return {
      credentials: await one('SELECT count(*) FROM credentials'),
      accountMetadata: await one('SELECT count(*) FROM account_metadata'),
      accountIdentities: await one('SELECT count(*) FROM account_identities'),
      quotaCounters: await one('SELECT count(*) FROM quota_counters'),
      quotaSnapshots: await one('SELECT count(*) FROM quota_snapshots'),
      auditEvents: await one('SELECT count(*) FROM audit_events'),
      gatewayKeys: await one('SELECT count(*) FROM gateway_keys'),
      activeGatewayKeys: await one('SELECT count(*) FROM gateway_keys WHERE revoked_at IS NULL'),
      mcpGrants: await one('SELECT count(*) FROM mcp_oauth_grants'),
      flowKeys: await one('SELECT count(*) FROM flow_keys'),
      ledger: await one('SELECT count(*) FROM import_ledger'),
      review: await one('SELECT count(*) FROM import_review_queue'),
      quarantine: await one('SELECT count(*) FROM import_quarantine'),
      runs: await one('SELECT count(*) FROM import_runs'),
    };
  }

  async function reasons(sql: SQL): Promise<string[]> {
    const rows = await tenantQuery<{ reason: string }>(
      sql,
      'SELECT DISTINCT reason FROM import_review_queue ORDER BY reason',
    );
    return rows.map((row) => row.reason);
  }

  test('imports twice without duplicating a record', async () => {
    const dir = directory();
    try {
      await makeExport(dir, {
        patchD1: (db) => {
          db.run(
            "UPDATE credentials SET ciphertext = ? WHERE provider = 'cloudflare' AND account_id = '00000000-0000-4000-8000-00000000000a'",
            [
              encryptHostedField(
                'fixture-cloudflare-token',
                {
                  provider: 'cloudflare',
                  capability: 'notifications',
                  field: 'cloudflareApiToken',
                  accountId: '00000000-0000-4000-8000-00000000000a',
                },
                HUB_STATE_KEY,
              ),
            ],
          );
        },
      });
      const { url, sql } = await database();
      const first = await runImport(options(join(dir, 'export'), url));
      expect(first.status).toBe('completed');
      const before = await counts(sql);
      expect(before.credentials).toBeGreaterThan(0);
      expect(before.accountMetadata).toBeGreaterThan(0);
      expect(before.auditEvents).toBeGreaterThan(0);
      expect(before.review).toBeGreaterThan(0);
      expect(before.runs).toBe(1);
      // No self-grant: imported gateway keys are retired and no MCP grant or Flow key exists.
      expect(before.gatewayKeys).toBeGreaterThan(0);
      expect(before.activeGatewayKeys).toBe(0);
      expect(before.mcpGrants).toBe(0);
      expect(before.flowKeys).toBe(0);

      const second = await runImport(options(join(dir, 'export'), url));
      expect(second.status).toBe('already-completed');
      expect(await counts(sql)).toEqual(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a Credential whose parent Account is missing is reviewed, not crashed', async () => {
    const dir = directory();
    try {
      await makeExport(dir, {
        patchD1: (db) => {
          db.run(
            "INSERT INTO credentials (provider, account_id, capability, field, ciphertext) VALUES ('cloudflare', 'ghost', 'notifications', 'cloudflareApiToken', 'v2.fixture.not-a-real-envelope')",
          );
        },
      });
      const { url, sql } = await database();
      await runImport(options(join(dir, 'export'), url));
      expect(await reasons(sql)).toContain('missing-parent-account');
      const rows = await tenantQuery<{ disposition: string }>(
        sql,
        "SELECT disposition FROM import_ledger WHERE source_key = 'cloudflare/ghost/notifications/cloudflareApiToken'",
      );
      expect(rows[0]?.disposition).toBe('review');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a legacy default Account and its Credentials are queued for review', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const { url, sql } = await database();
      await runImport(options(join(dir, 'export'), url));
      expect(await reasons(sql)).toContain('legacy-default-account');
      const rows = await tenantQuery<{ count: string }>(
        sql,
        "SELECT count(*) AS count FROM credentials WHERE account = 'default'",
      );
      expect(Number(rows[0]?.count)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a wrong source key turns Credentials into reconnect, not a crash', async () => {
    const dir = directory();
    try {
      await makeExport(dir, {
        patchD1: (db) => {
          db.run(
            "UPDATE credentials SET ciphertext = ? WHERE provider = 'cloudflare' AND account_id = '00000000-0000-4000-8000-00000000000a'",
            [
              encryptHostedField(
                'fixture-cloudflare-token',
                {
                  provider: 'cloudflare',
                  capability: 'notifications',
                  field: 'cloudflareApiToken',
                  accountId: '00000000-0000-4000-8000-00000000000a',
                },
                HUB_STATE_KEY,
              ),
            ],
          );
        },
      });
      const { url, sql } = await database();
      await runImport(
        options(join(dir, 'export'), url, {
          env: {
            OSTIA_IMPORT_HUB_STATE_KEY: Buffer.alloc(32, 9).toString('base64url'),
          },
        }),
      );
      expect(await reasons(sql)).toContain('credential-unverifiable');
      const rows = await tenantQuery<{ disposition: string }>(
        sql,
        "SELECT disposition FROM import_ledger WHERE source_key = 'cloudflare/00000000-0000-4000-8000-00000000000a/notifications/cloudflareApiToken'",
      );
      expect(rows[0]?.disposition).toBe('reconnect');
      const imported = await tenantQuery<{ count: string }>(
        sql,
        "SELECT count(*) AS count FROM credentials WHERE capability = 'notifications' AND account = 'fixture-account'",
      );
      expect(Number(imported[0]?.count)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a partial checkpoint resumes to the same result as one run', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const reference = await database();
      await runImport(options(join(dir, 'export'), reference.url));
      const expected = await counts(reference.sql);

      const resumedDb = await database();
      let seen = 0;
      await expect(
        runImport(
          options(join(dir, 'export'), resumedDb.url, {
            onRecord: () => {
              seen += 1;
              if (seen === 25) throw new Error('interrupted');
            },
          }),
        ),
      ).rejects.toThrow('interrupted');
      const midway = await counts(resumedDb.sql);
      expect(midway.runs).toBe(1);
      expect(midway.ledger).toBeGreaterThan(0);
      expect(midway.ledger).toBeLessThan(expected.ledger);

      const resumed = await runImport(options(join(dir, 'export'), resumedDb.url));
      expect(resumed.status).toBe('completed');
      expect(resumed.units.resumed).toBeGreaterThan(0);
      expect(await counts(resumedDb.sql)).toEqual(expected);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a transient failure is retried and leaves no quarantine', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const { url, sql } = await database();
      let faults = 0;
      await runImport(
        options(join(dir, 'export'), url, {
          beforeRecord: (record, attempt) => {
            if (faults === 0 && attempt === 1 && record.unit === 'd1:credentials') {
              faults += 1;
              throw Object.assign(new Error('serialization failure'), { code: '40001' });
            }
          },
        }),
      );
      expect(faults).toBe(1);
      const quarantined = await tenantQuery<{ count: string }>(
        sql,
        "SELECT count(*) AS count FROM import_quarantine WHERE reason = 'apply-failed'",
      );
      expect(Number(quarantined[0]?.count)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a tampered partition is quarantined and the rest is imported', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      await tamperUnit(join(dir, 'export'), 'd1:credentials', join(dir, 'tamper'));
      const { url, sql } = await database();
      const result = await runImport(options(join(dir, 'export'), url));
      expect(result.quarantine).toHaveLength(1);
      expect(result.quarantine[0]?.reason).toBe('partition-checksum-mismatch');
      const quarantined = await tenantQuery<{ count: string }>(
        sql,
        "SELECT count(*) AS count FROM import_quarantine WHERE reason = 'partition-checksum-mismatch'",
      );
      expect(Number(quarantined[0]?.count)).toBe(1);
      const credentials = await tenantQuery<{ count: string }>(
        sql,
        'SELECT count(*) AS count FROM credentials',
      );
      expect(Number(credentials[0]?.count)).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('credential-policy reconnect imports no Credential at all', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const { url, sql } = await database();
      await runImport(options(join(dir, 'export'), url, { credentialPolicy: 'reconnect' }));
      const rows = await tenantQuery<{ count: string }>(
        sql,
        'SELECT count(*) AS count FROM credentials',
      );
      expect(Number(rows[0]?.count)).toBe(0);
      expect(await reasons(sql)).toContain('credential-policy-reconnect');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an undecryptable Credentials document is a reconnect, not a quarantine', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const { url, sql } = await database();
      await runImport(
        options(join(dir, 'export'), url, {
          env: { OSTIA_IMPORT_HUB_STATE_KEY: HUB_STATE_KEY },
        }),
      );
      expect(await reasons(sql)).toContain('credentials-document-undecryptable');
      const rows = await tenantQuery<{ disposition: string }>(
        sql,
        "SELECT disposition FROM import_ledger WHERE source_unit = 'local:credentials.json'",
      );
      expect(rows[0]?.disposition).toBe('reconnect');
      const quarantined = await tenantQuery<{ count: string }>(
        sql,
        "SELECT count(*) AS count FROM import_quarantine WHERE reason = 'credentials-document-undecryptable'",
      );
      expect(Number(quarantined[0]?.count)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a source Account id is never rebound to another label', async () => {
    const { sql } = await database();
    const workspaceId = '22222222-2222-4222-8222-222222222222';
    await sql.unsafe(
      "INSERT INTO workspaces (id, slug, name) VALUES ($1, 'qa-identity', 'QA identity')",
      [workspaceId],
    );
    await sql.begin(async (tx) => {
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
      const db = {
        query: async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
          (await tx.unsafe(text, params as never[])) as T[],
      };
      const target = new ImportTarget(
        db,
        new EnvKeyring(new Map([['v1', Buffer.alloc(32, 3)]]), 'v1'),
        workspaceId,
      );
      const source = { unit: 'd1:provider_accounts', key: 'cloudflare/id-1', digest: 'sha256:x' };
      await target.apply(
        {
          kind: 'account',
          provider: 'cloudflare',
          account: 'first',
          externalId: 'id-1',
          source: 'hub-control',
          note: null,
          email: null,
        },
        source,
      );
      await expect(
        target.apply(
          {
            kind: 'account',
            provider: 'cloudflare',
            account: 'second',
            externalId: 'id-1',
            source: 'hub-control',
            note: null,
            email: null,
          },
          { ...source, key: 'cloudflare/id-2' },
        ),
      ).rejects.toThrow(TargetConflictError);
    });
  });

  test('a wrong snapshot passphrase is refused before any write', async () => {
    const dir = directory();
    try {
      await makeExport(dir);
      const { url, sql } = await database();
      await expect(
        runImport(
          options(join(dir, 'export'), url, { passphrase: 'wrong-export-key-not-a-secret' }),
        ),
      ).rejects.toThrow(/did not decrypt/u);
      const rows = await tenantQuery<{ count: string }>(
        sql,
        'SELECT count(*) AS count FROM import_runs',
      );
      expect(Number(rows[0]?.count)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
