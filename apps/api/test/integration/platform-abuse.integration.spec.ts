import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { AbuseLimitExceededError, AbuseLimiter } from '../../src/platform/abuse/abuse-limiter';
import { RequestAdmission } from '../../src/platform/abuse/request-admission';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import type { QuotaSnapshot } from '../../src/platform/quota/quota-contract';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = Date.parse('2026-12-18T08:00:00.000Z');
const FIXED_WINDOW = {
  kind: 'fixed' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
};

describe.skipIf(!url)('Abuse limits and request admission against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let abuse: AbuseLimiter;
  let quota: QuotaAdmission;
  let admission: RequestAdmission;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    abuse = new AbuseLimiter(database);
    quota = new QuotaAdmission(database, new AuditLog(database));
    admission = new RequestAdmission(abuse, quota);
  }, 120_000);

  beforeEach(async () => {
    await db.sql.unsafe('DELETE FROM abuse_limit_counters');
  });

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('counts per user and per Workspace and denies the first attempt over the limit', async () => {
    const decisions = [];
    for (let index = 0; index < 5; index += 1) {
      decisions.push(
        await abuse.admit({
          operation: 'account.export',
          userId: USER_A,
          workspaceId: WORKSPACE_A,
          now: NOW,
        }),
      );
    }
    expect(decisions.every((decision) => decision.allowed)).toBe(true);
    expect(decisions[4]!.checks.map((check) => [check.subjectKind, check.count])).toEqual([
      ['user', 5],
      ['workspace', 5],
    ]);
    const denied = await abuse.admit({
      operation: 'account.export',
      userId: USER_A,
      workspaceId: WORKSPACE_A,
      now: NOW,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.checks.every((check) => check.count === 5)).toBe(true);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);

    // The Workspace counter is shared: another user is refused even though
    // their own counter has room.
    const otherUser = await abuse.admit({
      operation: 'account.export',
      userId: USER_B,
      workspaceId: WORKSPACE_A,
      now: NOW,
    });
    expect(otherUser.allowed).toBe(false);
    expect(otherUser.checks.find((check) => check.subjectKind === 'user')?.allowed).toBe(true);
    expect(otherUser.checks.find((check) => check.subjectKind === 'workspace')?.allowed).toBe(
      false,
    );

    // A different Workspace has its own window.
    const otherWorkspace = await abuse.admit({
      operation: 'account.export',
      userId: USER_B,
      workspaceId: WORKSPACE_B,
      now: NOW,
    });
    expect(otherWorkspace.allowed).toBe(true);
  });

  test('a new window resets the count', async () => {
    for (let index = 0; index < 5; index += 1) {
      await abuse.admit({ operation: 'account.delete', userId: USER_A, now: NOW });
    }
    expect(
      (await abuse.admit({ operation: 'account.delete', userId: USER_A, now: NOW })).allowed,
    ).toBe(false);
    expect(
      (
        await abuse.admit({
          operation: 'account.delete',
          userId: USER_A,
          now: NOW + 60 * 60 * 1000,
        })
      ).allowed,
    ).toBe(true);
  });

  test('each operation has its own counter', async () => {
    for (let index = 0; index < 5; index += 1) {
      await abuse.admit({
        operation: 'account.export',
        userId: USER_A,
        workspaceId: WORKSPACE_A,
        now: NOW,
      });
    }
    expect(
      (
        await abuse.admit({
          operation: 'account.export',
          userId: USER_A,
          workspaceId: WORKSPACE_A,
          now: NOW,
        })
      ).allowed,
    ).toBe(false);
    // The export limit does not spend the delete budget of the same subjects.
    expect(
      (
        await abuse.admit({
          operation: 'account.delete',
          userId: USER_A,
          workspaceId: WORKSPACE_A,
          now: NOW,
        })
      ).allowed,
    ).toBe(true);
  });

  test('a beta admin operation is limited per user only', async () => {
    for (let index = 0; index < 10; index += 1) {
      await abuse.admit({ operation: 'beta.purge', userId: 'beta-admin', now: NOW });
    }
    const denied = await abuse.admit({ operation: 'beta.purge', userId: 'beta-admin', now: NOW });
    expect(denied.allowed).toBe(false);
    expect(denied.checks.map((check) => check.subjectKind)).toEqual(['user']);
    expect(denied.checks[0]!.count).toBe(10);
  });

  test('an allowed request records quota through the allocator', async () => {
    const snapshot: QuotaSnapshot = {
      workspaceId: WORKSPACE_A,
      scope: 'firecrawl:search:team',
      metric: 'credits',
      unit: 'credits',
      window: FIXED_WINDOW,
      limit: 100,
      used: 10,
      observedAt: '2026-12-18T07:55:00.000Z',
      expiresAt: '2026-12-18T10:00:00.000Z',
      source: 'collector:firecrawl',
      revision: 'abuse-quota-1',
    };
    await quota.recordSnapshot(snapshot);
    const attemptId = 'abuse-quota-allowed';
    const outcome = await admission.admit({
      operation: 'account.export',
      userId: USER_A,
      workspaceId: WORKSPACE_A,
      now: NOW,
      quota: {
        workspaceId: WORKSPACE_A,
        scope: snapshot.scope,
        metric: snapshot.metric,
        unit: 'credits',
        window: FIXED_WINDOW,
        amount: 2,
        attemptId,
        now: NOW,
      },
    });
    if (!outcome.allowed) throw new Error(`expected admission, got ${outcome.reason}`);
    expect(outcome.quota?.reason).toBe('allowed');
    const recorded = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe('SELECT attempt_id FROM quota_admissions WHERE attempt_id = $1', [attemptId]),
    );
    expect(recorded).toHaveLength(1);
    const ledger = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe('SELECT kind FROM quota_ledger WHERE attempt_id = $1', [attemptId]),
    );
    expect(ledger.map((row) => row.kind)).toEqual(['reserve']);
    await admission.confirm({ workspaceId: WORKSPACE_A, attemptId });
    const settled = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe('SELECT status FROM quota_reservations WHERE attempt_id = $1', [attemptId]),
    );
    expect(settled[0]?.status).toBe('confirmed');
  });

  test('an abuse denial never reaches the quota allocator', async () => {
    for (let index = 0; index < 5; index += 1) {
      await abuse.admit({
        operation: 'account.export',
        userId: USER_A,
        workspaceId: WORKSPACE_A,
        now: NOW,
      });
    }
    const attemptId = 'abuse-quota-denied';
    const outcome = await admission.admit({
      operation: 'account.export',
      userId: USER_A,
      workspaceId: WORKSPACE_A,
      now: NOW,
      quota: {
        workspaceId: WORKSPACE_A,
        scope: 'firecrawl:search:team',
        metric: 'credits',
        unit: 'credits',
        window: FIXED_WINDOW,
        amount: 1,
        attemptId,
        now: NOW,
      },
    });
    expect(outcome.allowed).toBe(false);
    expect(outcome.reason).toBe('abuse-limit');
    const recorded = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe('SELECT 1 FROM quota_admissions WHERE attempt_id = $1', [attemptId]),
    );
    expect(recorded).toHaveLength(0);
    expect(AbuseLimitExceededError).toBeDefined();
  });
});
