import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import { CredentialStore } from '../../src/platform/credentials/credential-store';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import type { AuditActor } from '../../src/platform/identity/principal';
import { PlatformModule } from '../../src/platform/http/platform.module';
import { WorkspaceCollectorModule } from '../../src/quotas/collectors/workspace-collector.module';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const ALPHA = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('the quota collector inside a booted app', () => {
  let db: TestDatabase;
  let setup: SqlDatabase;
  let app: INestApplication | undefined;
  const keyring = new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1');
  const realFetch = globalThis.fetch;
  const previous = process.env.OSTIA_COLLECTOR;

  const runs = () =>
    setup.withWorkspace(ALPHA, (tenant) =>
      tenant.query<{ status: string }>(
        'SELECT status FROM collector_runs WHERE workspace_id = $1',
        [ALPHA],
      ),
    );
  // Advisory locks are per database: only this test database's holders count.
  const lockHolders = async () =>
    Number(
      (
        await setup.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND granted
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
        )
      )[0]!.n,
    );

  async function boot(): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      imports: [PlatformModule.forRoot({ databaseUrl: db.url, keyring }), WorkspaceCollectorModule],
    }).compile();
    const booted = moduleRef.createNestApplication();
    await booted.init();
    return booted;
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    setup = new SqlDatabase(db.url);
    await new CredentialStore(setup, keyring).put(
      {
        workspaceId: ALPHA,
        provider: 'resend',
        account: 'default',
        capability: 'notifications',
        field: 'resendApiKey',
      },
      'fake-alpha-resend-key',
      ACTOR,
    );
    // The Provider answers with a verified free allowance; nothing leaves the machine.
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          emails: {
            daily: {
              limit: 100,
              used: 3,
              resets_at: new Date(Date.now() + 3_600_000).toISOString(),
            },
            monthly: {
              limit: 3_000,
              used: 40,
              resets_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;
  }, 120_000);

  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (previous === undefined) delete process.env.OSTIA_COLLECTOR;
    else process.env.OSTIA_COLLECTOR = previous;
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await setup?.close();
    await db?.drop();
  }, 60_000);

  test('with OSTIA_COLLECTOR=1 the booted app measures in the background and lets go on shutdown', async () => {
    process.env.OSTIA_COLLECTOR = '1';
    app = await boot();

    for (let i = 0; i < 100 && (await runs()).length === 0; i += 1) await Bun.sleep(50);
    expect((await runs()).map((row) => row.status)).toEqual(['succeeded']);
    expect(await lockHolders()).toBe(1);

    await app.close();
    app = undefined;
    expect(await lockHolders()).toBe(0);
  });

  test('by default the booted app never measures and never takes the writer lock', async () => {
    delete process.env.OSTIA_COLLECTOR;
    await setup.withWorkspace(ALPHA, (tenant) =>
      tenant.query('DELETE FROM collector_runs WHERE workspace_id = $1', [ALPHA]),
    );
    app = await boot();
    await Bun.sleep(400);
    expect(await runs()).toEqual([]);
    expect(await lockHolders()).toBe(0);
  });
});
