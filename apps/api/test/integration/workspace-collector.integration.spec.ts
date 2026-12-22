import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { AnalyticsReadModel } from '../../src/analytics/read-model';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { CredentialStore } from '../../src/platform/credentials/credential-store';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import type { AuditActor } from '../../src/platform/identity/principal';
import { acquireWriterLockFrom } from '../../src/platform/jobs/writer-lock';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import { CollectorScheduler } from '../../src/quotas/collectors/collector-scheduler';
import { CollectorRegistry } from '../../src/quotas/collectors/collector-registry';
import { collectedCollectors } from '../../src/quotas/collectors/workspace-collector.module';
import {
  COLLECTOR_RUN_RETENTION_DAYS,
  QUOTA_SNAPSHOT_RETENTION_DAYS,
  WorkspaceCollector,
} from '../../src/quotas/collectors/workspace-collector';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';
import { SQL } from 'bun';

const url = process.env.DATABASE_URL;
const ALPHA = '11111111-1111-4111-8111-111111111111';
const BETA = '22222222-2222-4222-8222-222222222222';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const START = Date.now();

type Call = { readonly url: string; readonly authorization: string };

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('Workspace quota collector against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let credentials: CredentialStore;
  let analytics: AnalyticsReadModel;
  let collector: WorkspaceCollector;
  let bump = 0;
  const calls: Call[] = [];
  /** What the Provider answers, by usage URL; a missing entry is a network failure. */
  const answers = new Map<string, () => Response>();
  const realFetch = globalThis.fetch;

  // Close to the real clock (freshness is judged against it) yet strictly
  // increasing, so two runs never share an observation instant.
  const tick = () => Date.now() + (bump += 1);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const resendUsage = (used = 7) =>
    json({
      emails: {
        daily: { limit: 100, used, resets_at: new Date(START + 6 * 3_600_000).toISOString() },
        monthly: {
          limit: 3_000,
          used: 410,
          resets_at: new Date(START + 10 * 86_400_000).toISOString(),
        },
      },
    });
  const context7Usage = () =>
    json({
      plan: 'free',
      usageResetsAt: new Date(START + 10 * 86_400_000).toISOString(),
      member: { requests: 250, includedInPlan: 1_000 },
    });

  const put = (
    workspaceId: string,
    provider: string,
    account: string,
    capability: string,
    field: string,
    value: string,
  ) => credentials.put({ workspaceId, provider, account, capability, field }, value, ACTOR);

  const runs = (workspaceId: string) =>
    db.withWorkspace(workspaceId, (sql) =>
      sql.unsafe<{
        provider: string;
        account: string;
        status: string;
        error: string | null;
        started_at: Date;
      }>(
        // Filtered by Workspace on purpose: where the database role bypasses Row
        // Level Security (a superuser, as in CI) the filter is the only scope.
        `SELECT provider, account, status, error, started_at FROM collector_runs
          WHERE workspace_id = $1 ORDER BY started_at, provider`,
        [workspaceId],
      ),
    );
  const snapshotCount = (workspaceId: string) =>
    db.withWorkspace(workspaceId, async (sql) =>
      Number(
        (
          await sql.unsafe<{ n: number }>(
            'SELECT count(*)::int AS n FROM quota_snapshots WHERE workspace_id = $1',
            [workspaceId],
          )
        )[0]!.n,
      ),
    );

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    credentials = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
    );
    analytics = new AnalyticsReadModel(database, credentials, [
      { name: 'resend', capabilities: ['notifications'], mode: 'live' },
      { name: 'context7', capabilities: ['ai'], mode: 'live' },
      { name: 'firecrawl', capabilities: ['search'], mode: 'live' },
    ]);
    collector = new WorkspaceCollector({
      db: database,
      credentials,
      quota: new QuotaAdmission(database, new AuditLog(database)),
      // The real Context7, Firecrawl and Resend collectors: only the network is replaced.
      collectors: collectedCollectors(new CollectorRegistry()),
      now: tick,
    });

    await put(ALPHA, 'resend', 'default', 'notifications', 'resendApiKey', 'fake-alpha-resend-key');
    await put(ALPHA, 'context7', 'work', 'ai', 'context7ApiKey', 'fake-alpha-context7-key');
    await put(BETA, 'resend', 'default', 'notifications', 'resendApiKey', 'fake-beta-resend-key');

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = String(input);
      const authorization = new Headers(init?.headers).get('authorization') ?? '';
      calls.push({ url: target, authorization });
      const answer = answers.get(target);
      if (!answer) throw new TypeError('network unreachable');
      return answer();
    }) as typeof fetch;
    answers.set('https://api.resend.com/usage', () => resendUsage());
    answers.set('https://context7.com/api/v2/usage', () => context7Usage());
  }, 120_000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('each Workspace is measured with its own key and the Analytics page reads the evidence', async () => {
    const results = await collector.collect(ALPHA);
    expect(results.map((r) => [r.provider, r.account, r.status, r.snapshots])).toEqual([
      ['context7', 'work', 'succeeded', 1],
      ['resend', 'default', 'succeeded', 2],
    ]);

    // Alpha's Credentials opened under Alpha's key, and only Alpha's.
    expect(calls.map((c) => c.authorization).sort()).toEqual([
      'Bearer fake-alpha-context7-key',
      'Bearer fake-alpha-resend-key',
    ]);
    expect(await snapshotCount(ALPHA)).toBe(3);
    // Beta has not been measured: Alpha's run left nothing in Beta's rows.
    expect(await snapshotCount(BETA)).toBe(0);
    expect(await runs(BETA)).toEqual([]);

    const report = await analytics.reports(ALPHA);
    const resend = report.find((row) => row.provider === 'resend');
    expect(resend?.unknown).toBe(false);
    expect(resend?.reason).toBe('ready');
    // The monthly window (410 of 3000) binds, not the daily one (7 of 100).
    expect(resend?.headroomPercent).toBeCloseTo(86.3, 1);
    expect(resend?.measurement?.metrics.map(({ unit }) => unit)).toEqual(['emails', 'emails']);
    const context7 = report.find((row) => row.provider === 'context7');
    expect(context7?.headroomPercent).toBe(75);

    const last = await analytics.collector(ALPHA);
    expect(last?.lastSuccessAt).not.toBeNull();
    expect(last?.lastError).toBeNull();
  });

  test('another Workspace is measured with its own key', async () => {
    calls.length = 0;
    const results = await collector.collect(BETA);
    expect(results.map((r) => [r.provider, r.status])).toEqual([['resend', 'succeeded']]);
    expect(calls.map((c) => c.authorization)).toEqual(['Bearer fake-beta-resend-key']);
  });

  test('a later run is newer evidence, so a healthy scope never goes stale', async () => {
    const before = await snapshotCount(ALPHA);
    await collector.collect(ALPHA);
    expect(await snapshotCount(ALPHA)).toBe(before + 3);
  });

  test('a rejected key is a failed run with a fixed message, never the Provider words', async () => {
    answers.set('https://api.resend.com/usage', () =>
      json({ message: 'SECRET-UPSTREAM-BODY token fake-alpha-resend-key is revoked' }, 401),
    );
    const before = await snapshotCount(ALPHA);
    const results = await collector.collect(ALPHA);
    const resend = results.find((r) => r.provider === 'resend');
    expect(resend).toMatchObject({ status: 'failed', snapshots: 0 });
    expect(resend?.error).toBe('The Provider rejected the Credential (HTTP 401).');
    // The other Account of the same Workspace was still measured.
    expect(results.find((r) => r.provider === 'context7')?.status).toBe('succeeded');
    // Failure stores no evidence of its own.
    expect(await snapshotCount(ALPHA)).toBe(before + 1);

    const stored = JSON.stringify(await runs(ALPHA));
    expect(stored).not.toContain('SECRET-UPSTREAM-BODY');
    expect(stored).not.toContain('fake-alpha-resend-key');

    const last = await analytics.collector(ALPHA);
    expect(last?.lastError).toBe('The Provider rejected the Credential (HTTP 401).');
    expect(last?.lastSuccessAt).not.toBeNull();
  });

  test('an unreachable Provider and a timeout are failed runs with their own message', async () => {
    answers.delete('https://api.resend.com/usage');
    const unreachable = (await collector.collect(BETA)).find((r) => r.provider === 'resend');
    expect(unreachable?.status).toBe('failed');
    expect(unreachable?.error).toBe('The Provider usage call could not be completed.');

    answers.set('https://api.resend.com/usage', () => {
      throw Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' });
    });
    const timedOut = (await collector.collect(BETA)).find((r) => r.provider === 'resend');
    expect(timedOut?.error).toBe('The Provider usage call timed out.');
  });

  test('an answer that does not verify the free allowance is a failed run, not a measurement', async () => {
    answers.set('https://api.resend.com/usage', () =>
      json({
        emails: {
          daily: { limit: 1_000, used: 1, resets_at: new Date(START + 3_600_000).toISOString() },
          monthly: {
            limit: 50_000,
            used: 1,
            resets_at: new Date(START + 86_400_000).toISOString(),
          },
        },
      }),
    );
    const before = await snapshotCount(BETA);
    const resend = (await collector.collect(BETA)).find((r) => r.provider === 'resend');
    expect(resend).toMatchObject({
      status: 'failed',
      snapshots: 0,
      error: 'The Provider answer did not verify the free allowance.',
    });
    expect(await snapshotCount(BETA)).toBe(before);
  });

  test('a Credential that cannot be opened fails the run and leaves an audit trail', async () => {
    const wrong = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
    );
    const blind = new WorkspaceCollector({
      db: database,
      credentials: wrong,
      quota: new QuotaAdmission(database, new AuditLog(database)),
      collectors: collectedCollectors(new CollectorRegistry()),
      now: tick,
    });
    // `wrong` lists the same rows but holds another key, as after a key mix-up.
    const resend = (await blind.collect(BETA)).find((r) => r.provider === 'resend');
    expect(resend).toMatchObject({
      status: 'failed',
      error: 'The stored Credential could not be opened.',
    });
    const audit = await db.withWorkspace(BETA, (sql) =>
      sql.unsafe<{ actor_id: string }>(
        "SELECT actor_id FROM audit_events WHERE workspace_id = $1 AND action = 'credential.read_failed'",
        [BETA],
      ),
    );
    expect(audit.map((row) => row.actor_id)).toContain('quota-collector');
  });

  test('runs older than the retention window are dropped, recent ones stay', async () => {
    answers.set('https://api.resend.com/usage', () => resendUsage());
    const old = new Date(
      Date.now() - (COLLECTOR_RUN_RETENTION_DAYS + 1) * 86_400_000,
    ).toISOString();
    await db.withWorkspace(BETA, (sql) =>
      sql.unsafe(
        `INSERT INTO collector_runs
           (id, workspace_id, provider, capability, account, status, started_at, finished_at, error)
         VALUES ($1, $2, 'resend', 'notifications', 'ancient', 'succeeded', $3, $3, NULL)`,
        [randomUUID(), BETA, old],
      ),
    );
    expect((await runs(BETA)).some((r) => r.account === 'ancient')).toBe(true);
    await collector.collect(BETA);
    const after = await runs(BETA);
    expect(after.some((r) => r.account === 'ancient')).toBe(false);
    expect(after.length).toBeGreaterThan(0);
  });

  describe('snapshot retention', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const stale = QUOTA_SNAPSHOT_RETENTION_DAYS + 10;

    /** One stored snapshot, written directly so its age is chosen, not measured. */
    const seed = (workspaceId: string, scope: string, revision: string, age: number) =>
      db.withWorkspace(workspaceId, async (sql) => {
        const id = randomUUID();
        await sql.unsafe(
          `INSERT INTO quota_snapshots
             (id, workspace_id, scope, metric, window_key, window_spec, unit, capacity, used,
              observed_at, expires_at, source, revision)
           VALUES ($1, $2, $3, 'emails', 'lifetime', '{"kind":"lifetime"}'::jsonb, 'count', 100, 10,
                   $4, $5, 'test', $6)`,
          [id, workspaceId, scope, daysAgo(age), daysAgo(age - 1), revision],
        );
        return id;
      });
    const revisions = (workspaceId: string, scope: string) =>
      db.withWorkspace(workspaceId, async (sql) =>
        (
          await sql.unsafe<{ revision: string }>(
            'SELECT revision FROM quota_snapshots WHERE workspace_id = $1 AND scope = $2 ORDER BY revision',
            [workspaceId, scope],
          )
        ).map((row) => row.revision),
      );

    test('superseded evidence past the window goes; the newest of each window stays', async () => {
      answers.set('https://api.resend.com/usage', () => resendUsage());
      await seed(BETA, 'ret:superseded', 'a', stale);
      await seed(BETA, 'ret:superseded', 'b', stale - 5);
      await seed(BETA, 'ret:superseded', 'c', 1);
      await seed(BETA, 'ret:only-one', 'd', stale);
      await seed(BETA, 'ret:recent-pair', 'e', 20);
      await seed(BETA, 'ret:recent-pair', 'f', 1);

      await collector.collect(BETA);

      expect(await revisions(BETA, 'ret:superseded')).toEqual(['c']);
      // Nothing newer exists, so the report keeps showing it as stale, not unknown.
      expect(await revisions(BETA, 'ret:only-one')).toEqual(['d']);
      // Inside the window the history stays.
      expect(await revisions(BETA, 'ret:recent-pair')).toEqual(['e', 'f']);
    });

    test('evidence a counter, ledger entry or admission points at is never deleted', async () => {
      answers.set('https://api.resend.com/usage', () => resendUsage());
      const pinnedByCounter = await seed(BETA, 'ret:pinned', 'old-counter', stale);
      const pinnedByAdmission = await seed(BETA, 'ret:pinned', 'old-admission', stale);
      await seed(BETA, 'ret:pinned', 'old-free', stale);
      await seed(BETA, 'ret:pinned', 'new', 1);
      await db.withWorkspace(BETA, async (sql) => {
        await sql.unsafe(
          `INSERT INTO quota_counters
             (id, workspace_id, scope, metric, window_key, unit, capacity, last_snapshot_id)
           VALUES ($1, $2, 'ret:pinned', 'emails', 'lifetime', 'count', 100, $3)`,
          [randomUUID(), BETA, pinnedByCounter],
        );
        await sql.unsafe(
          `INSERT INTO quota_admissions
             (id, workspace_id, attempt_id, scope, metric, window_key, unit, requested, allowed,
              reason, snapshot_id)
           VALUES ($1, $2, $3, 'ret:pinned', 'emails', 'lifetime', 'count', 1, true, 'admitted', $4)`,
          [randomUUID(), BETA, `attempt-${randomUUID()}`, pinnedByAdmission],
        );
      });

      // A foreign key violation here would abort the whole prune and fail the run.
      await collector.collect(BETA);

      expect(await revisions(BETA, 'ret:pinned')).toEqual(['new', 'old-admission', 'old-counter']);
    });

    test("one Workspace's collection never prunes another Workspace's history", async () => {
      answers.set('https://api.resend.com/usage', () => resendUsage());
      await seed(ALPHA, 'ret:alpha', 'old', stale);
      await seed(ALPHA, 'ret:alpha', 'new', 1);

      await collector.collect(BETA);

      expect(await revisions(ALPHA, 'ret:alpha')).toEqual(['new', 'old']);
    });
  });

  describe('the scheduler', () => {
    let rival: SQL;

    beforeAll(() => {
      rival = new SQL(db.url, { max: 2 });
    });

    afterAll(async () => {
      await rival.close();
    });

    /** One scheduler per test, always handed back: the writer lock is one per database. */
    async function withScheduler(
      run: (scheduler: CollectorScheduler) => Promise<void>,
      using: WorkspaceCollector = collector,
    ): Promise<void> {
      const scheduler = new CollectorScheduler(database, using, { enabled: true });
      try {
        await run(scheduler);
      } finally {
        await scheduler.onModuleDestroy();
      }
    }
    const stub = (collect: (id: string) => Promise<unknown>) =>
      ({ collect }) as unknown as WorkspaceCollector;

    test('stays on standby while another process is the writer, then takes over', () =>
      withScheduler(async (scheduler) => {
        const writer = await acquireWriterLockFrom(rival);
        expect(writer).not.toBeNull();
        expect(await scheduler.tick()).toEqual({ status: 'standby' });
        await writer!.release();
        expect(await scheduler.tick()).toEqual({
          status: 'collected',
          workspaces: 2,
          failedWorkspaces: 0,
        });
      }));

    test('skips a Workspace that is being deleted', () =>
      withScheduler(async (scheduler) => {
        await database.query('UPDATE workspaces SET deleted_at = now() WHERE id = $1', [BETA]);
        try {
          const before = (await runs(BETA)).length;
          expect(await scheduler.tick()).toEqual({
            status: 'collected',
            workspaces: 1,
            failedWorkspaces: 0,
          });
          expect((await runs(BETA)).length).toBe(before);
        } finally {
          await database.query('UPDATE workspaces SET deleted_at = NULL WHERE id = $1', [BETA]);
        }
      }));

    test('one failing Workspace never stops the others', () =>
      withScheduler(
        async (scheduler) => {
          expect(await scheduler.tick()).toEqual({
            status: 'collected',
            workspaces: 2,
            failedWorkspaces: 1,
          });
        },
        stub(async (id) => {
          if (id === ALPHA) throw new Error('database unavailable');
          return [];
        }),
      ));

    test('a writer whose session was ended takes the lock again on the next tick', () =>
      withScheduler(async (scheduler) => {
        expect((await scheduler.tick()).status).toBe('collected');
        const [holder] = await database.query<{ pid: number }>(
          `SELECT pid FROM pg_locks
            WHERE locktype = 'advisory' AND granted AND objsubid = 1`,
        );
        expect(holder).toBeDefined();
        await database.query('SELECT pg_terminate_backend($1)', [holder!.pid]);
        for (let i = 0; i < 40; i += 1) {
          const left = await database.query(
            "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND pid = $1",
            [holder!.pid],
          );
          if (left.length === 0) break;
          await Bun.sleep(50);
        }
        // The writer has not been told; the next tick notices and asks again.
        expect((await scheduler.tick()).status).toBe('collected');
      }));

    test('a tick that starts while another runs does nothing', () =>
      withScheduler(
        async (scheduler) => {
          const first = scheduler.tick();
          expect(await scheduler.tick()).toEqual({ status: 'busy' });
          expect((await first).status).toBe('collected');
        },
        stub(async () => {
          await Bun.sleep(150);
          return [];
        }),
      ));

    test('a disabled scheduler never starts a timer or takes the lock', async () => {
      const off = new CollectorScheduler(database, collector, { enabled: false });
      off.onModuleInit();
      const probe = await acquireWriterLockFrom(rival);
      expect(probe).not.toBeNull();
      await probe!.release();
      await off.onModuleDestroy();
    });
  });
});
