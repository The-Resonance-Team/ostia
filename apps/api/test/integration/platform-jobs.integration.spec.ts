import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { JobIdempotencyConflictError, JobQueue } from '../../src/platform/jobs/job-queue';
import { JobCrash, JobRunner } from '../../src/platform/jobs/job-runner';
import type { AuditActor } from '../../src/platform/identity/principal';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
// One Workspace per claiming test keeps a leftover queued job from another
// test out of the claim.
const WS_LEASE = '33333333-3333-4333-8333-333333333333';
const WS_CRASH = '44444444-4444-4444-8444-444444444444';
const WS_FAIL = '55555555-5555-4555-8555-555555555555';
const WS_ISO = '66666666-6666-4666-8666-666666666666';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const MACHINE: AuditActor = { kind: 'gateway_key', id: 'gateway-key-1' };

describe.skipIf(!url)('Job queue and runner against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let queue: JobQueue;
  let runner: JobRunner;
  const observedActors: AuditActor[] = [];

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    for (const [id, slug] of [
      [WS_LEASE, 'lease'],
      [WS_CRASH, 'crash'],
      [WS_FAIL, 'fail'],
      [WS_ISO, 'isolation'],
    ] as const) {
      await db.sql.unsafe('INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, $2)', [
        id,
        slug,
      ]);
    }
    database = new SqlDatabase(db.url);
    queue = new JobQueue(database, new AuditLog(database));
    runner = new JobRunner(
      queue,
      database,
      {
        'test.effect': async (context) => {
          observedActors.push(context.actor);
          await context.db.withWorkspace(context.job.workspaceId, async (tx) => {
            const applied = await context.queue.claimEffect(
              tx,
              context.job.workspaceId,
              context.job.id,
              'probe',
            );
            if (applied) {
              await tx.query('INSERT INTO job_probe (key) VALUES ($1)', [context.job.id]);
            }
          });
          if (context.job.attempts === 1) throw new JobCrash();
        },
        'test.fail': async () => {
          throw new Error('handler exploded');
        },
      },
      { leaseSeconds: 30, retryDelaySeconds: 0 },
    );
    await db.sql.unsafe('CREATE TABLE job_probe (key text PRIMARY KEY)');
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('enqueue is idempotent per Workspace, kind and key', async () => {
    const first = await queue.enqueue({
      workspaceId: WORKSPACE_A,
      kind: 'test.effect',
      idempotencyKey: 'enqueue-key-1',
      payload: { value: 1 },
      actor: ACTOR,
    });
    expect(first.created).toBe(true);
    const again = await queue.enqueue({
      workspaceId: WORKSPACE_A,
      kind: 'test.effect',
      idempotencyKey: 'enqueue-key-1',
      payload: { value: 1 },
      actor: ACTOR,
    });
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(first.job.id);
    await expect(
      queue.enqueue({
        workspaceId: WORKSPACE_A,
        kind: 'test.effect',
        idempotencyKey: 'enqueue-key-1',
        payload: { value: 2 },
        actor: ACTOR,
      }),
    ).rejects.toThrow(JobIdempotencyConflictError);
  });

  test('a lease is exclusive and completion is fenced', async () => {
    const { job } = await queue.enqueue({
      workspaceId: WS_LEASE,
      kind: 'test.noop',
      idempotencyKey: 'lease-key-1',
      actor: ACTOR,
    });
    const claimed = await queue.claim({ worker: 'worker-a', workspaceId: WS_LEASE });
    expect(claimed).toMatchObject({ id: job.id, status: 'running', attempts: 1 });
    expect(await queue.claim({ worker: 'worker-b', workspaceId: WS_LEASE })).toBeUndefined();
    expect(
      await queue.complete({
        workspaceId: WS_LEASE,
        jobId: job.id,
        worker: 'worker-b',
        attempt: 1,
        actor: ACTOR,
      }),
    ).toBe(false);
    expect(
      await queue.complete({
        workspaceId: WS_LEASE,
        jobId: job.id,
        worker: 'worker-a',
        attempt: 2,
        actor: ACTOR,
      }),
    ).toBe(false);
    expect(
      await queue.complete({
        workspaceId: WS_LEASE,
        jobId: job.id,
        worker: 'worker-a',
        attempt: 1,
        actor: ACTOR,
      }),
    ).toBe(true);
    expect(await queue.get(WS_LEASE, job.id)).toMatchObject({ status: 'succeeded' });
  });

  test('a crashed worker is reclaimed without applying its effect twice', async () => {
    const { job } = await queue.enqueue({
      workspaceId: WS_CRASH,
      kind: 'test.effect',
      idempotencyKey: 'crash-key-1',
      actor: MACHINE,
    });
    const crashed = await runner.runOnce('worker-crash', WS_CRASH);
    expect(crashed.status).toBe('crashed');
    const probe = async () =>
      (await db.sql.unsafe('SELECT count(*)::int AS count FROM job_probe')) as Array<{
        count: string;
      }>;
    expect(Number((await probe())[0]!.count)).toBe(1);
    expect(await queue.get(WS_CRASH, job.id)).toMatchObject({
      status: 'running',
      attempts: 1,
      leaseOwner: 'worker-crash',
    });

    // Simulate the lease running out instead of sleeping in the test.
    await db.withWorkspace(WS_CRASH, (tenant) =>
      tenant.unsafe(
        "UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1",
        [job.id],
      ),
    );

    const reclaimed = await runner.runOnce('worker-reclaim', WS_CRASH);
    expect(reclaimed).toMatchObject({ status: 'succeeded', jobId: job.id, attempt: 2 });
    expect(Number((await probe())[0]!.count)).toBe(1);
    expect(observedActors).toContainEqual(MACHINE);
    const effects = await db.withWorkspace(WS_CRASH, (tenant) =>
      tenant.unsafe<{ count: string }>(
        'SELECT count(*)::int AS count FROM job_effects WHERE job_id = $1',
        [job.id],
      ),
    );
    expect(Number(effects[0]!.count)).toBe(1);

    // The crashed worker's late completion is rejected by the fencing check.
    expect(
      await queue.complete({
        workspaceId: WS_CRASH,
        jobId: job.id,
        worker: 'worker-crash',
        attempt: 1,
        actor: MACHINE,
      }),
    ).toBe(false);
    expect(await queue.get(WS_CRASH, job.id)).toMatchObject({
      status: 'succeeded',
      attempts: 2,
    });
  });

  test('a failing handler retries and is buried at its attempt limit', async () => {
    const { job } = await queue.enqueue({
      workspaceId: WS_FAIL,
      kind: 'test.fail',
      idempotencyKey: 'fail-key-1',
      actor: ACTOR,
      maxAttempts: 2,
    });
    expect((await runner.runOnce('worker-fail', WS_FAIL)).status).toBe('retried');
    expect(await queue.get(WS_FAIL, job.id)).toMatchObject({ status: 'queued', attempts: 1 });
    expect((await runner.runOnce('worker-fail', WS_FAIL)).status).toBe('dead');
    expect(await queue.get(WS_FAIL, job.id)).toMatchObject({ status: 'dead', attempts: 2 });
  });

  test('claims stay inside their Workspace', async () => {
    await queue.enqueue({
      workspaceId: WS_ISO,
      kind: 'test.noop',
      idempotencyKey: 'isolation-key-1',
      actor: ACTOR,
    });
    expect(await queue.claim({ worker: 'worker-x', workspaceId: WORKSPACE_B })).toBeUndefined();
    expect(await queue.claim({ worker: 'worker-x', workspaceId: WS_ISO })).not.toBeUndefined();
  });
});
