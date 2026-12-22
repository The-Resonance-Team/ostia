import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { CredentialStore } from '../../src/platform/credentials/credential-store';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import type { AuditActor } from '../../src/platform/identity/principal';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import { CollectorRegistry } from '../../src/quotas/collectors/collector-registry';
import { WorkspaceCollector } from '../../src/quotas/collectors/workspace-collector';
import { collectedCollectors } from '../../src/quotas/collectors/workspace-collector.module';
import { FREE_BANDWIDTH_BYTES } from '../../src/quotas/collectors/upstash.collector';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const ALPHA = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const EMAIL = 'fake-alpha@example.invalid';
const API_KEY = 'fake-alpha-upstash-key';
const BASIC = `Basic ${Buffer.from(`${EMAIL}:${API_KEY}`).toString('base64')}`;

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('the Upstash quota collector against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let collector: WorkspaceCollector;
  let databases: unknown[] = [];
  let bandwidth = 0;
  const authorizations: string[] = [];
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    const credentials = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
    );
    collector = new WorkspaceCollector({
      db: database,
      credentials,
      quota: new QuotaAdmission(database, new AuditLog(database)),
      collectors: collectedCollectors(new CollectorRegistry()),
    });
    // Upstash credentials belong to the account, not to one capability: stored
    // the way the Upstash module stores them, under the shared scope.
    for (const [field, value] of [
      ['upstashEmail', EMAIL],
      ['upstashApiKey', API_KEY],
    ] as const) {
      await credentials.put(
        {
          workspaceId: ALPHA,
          provider: 'upstash',
          account: 'default',
          capability: '__shared',
          field,
        },
        value,
        ACTOR,
      );
    }
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = String(input);
      authorizations.push(new Headers(init?.headers).get('authorization') ?? '');
      if (target.endsWith('/redis/databases')) return Response.json(databases);
      if (target.includes('/redis/stats/'))
        return Response.json({ total_monthly_bandwidth: bandwidth });
      throw new TypeError('network unreachable');
    }) as typeof fetch;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await database?.close();
    await db?.drop();
  }, 60_000);

  const lastRun = async () =>
    (
      await db.withWorkspace(ALPHA, (sql) =>
        sql.unsafe<{ status: string; error: string | null }>(
          `SELECT status, error FROM collector_runs
            WHERE workspace_id = $1 AND provider = 'upstash' ORDER BY started_at DESC LIMIT 1`,
          [ALPHA],
        ),
      )
    )[0];

  test('measures the free bandwidth of the account with its own credentials', async () => {
    databases = [{ database_id: 'db-1', type: 'free' }];
    bandwidth = 4_200_000_000;

    const results = await collector.collect(ALPHA);

    expect(results.map((r) => [r.provider, r.status])).toEqual([['upstash', 'succeeded']]);
    expect(authorizations.length).toBeGreaterThan(0);
    expect(authorizations.every((header) => header === BASIC)).toBe(true);
    const rows = await db.withWorkspace(ALPHA, (sql) =>
      sql.unsafe<{ scope: string; metric: string; capacity: string; used: string }>(
        `SELECT scope, metric, capacity, used FROM quota_snapshots WHERE workspace_id = $1`,
        [ALPHA],
      ),
    );
    expect(rows.map((r) => [r.scope, r.metric, Number(r.capacity), Number(r.used)])).toEqual([
      ['upstash:cache:default', 'bandwidth', FREE_BANDWIDTH_BYTES, 4_200_000_000],
    ]);
  });

  test('an account with paid databases only has no verified free allowance', async () => {
    databases = [{ database_id: 'db-paid', type: 'payg' }];

    const results = await collector.collect(ALPHA);

    expect(results.map((r) => r.status)).toEqual(['failed']);
    expect(await lastRun()).toEqual({
      status: 'failed',
      error: 'The Provider answer did not verify the free allowance.',
    });
  });
});
