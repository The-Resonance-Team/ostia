import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import type { QuotaAdmissionRequest, QuotaSnapshot } from '../../src/platform/quota/quota-contract';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-12-16T08:00:00.000Z');
const FIXED_WINDOW = {
  kind: 'fixed' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
};

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('Quota admission against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let quota: QuotaAdmission;

  function snapshot(overrides: Partial<QuotaSnapshot> = {}): QuotaSnapshot {
    return {
      workspaceId: WORKSPACE_A,
      scope: 'firecrawl:search:team',
      metric: 'credits',
      unit: 'credits',
      window: FIXED_WINDOW,
      limit: 100,
      used: 10,
      observedAt: '2026-12-16T07:55:00.000Z',
      expiresAt: '2026-12-16T09:00:00.000Z',
      source: 'collector:firecrawl',
      revision: 'rev-1',
      ...overrides,
    };
  }

  function request(overrides: Partial<QuotaAdmissionRequest> = {}): QuotaAdmissionRequest {
    return {
      workspaceId: WORKSPACE_A,
      scope: 'firecrawl:search:team',
      metric: 'credits',
      unit: 'credits',
      window: FIXED_WINDOW,
      amount: 5,
      attemptId: `attempt-${Math.random().toString(36).slice(2)}`,
      now: NOW,
      ...overrides,
    };
  }

  async function counter(scope: string) {
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ capacity: string; used: string; reserved: string; version: string }>(
        `SELECT capacity, used, reserved, version FROM quota_counters
          WHERE workspace_id = $1 AND scope = $2`,
        [WORKSPACE_A, scope],
      ),
    );
    return rows[0]
      ? {
          capacity: Number(rows[0].capacity),
          used: Number(rows[0].used),
          reserved: Number(rows[0].reserved),
          version: Number(rows[0].version),
        }
      : undefined;
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    quota = new QuotaAdmission(database, new AuditLog(database));
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('missing evidence fails closed, including a pinned route', async () => {
    const plain = await quota.admit(request({ scope: 'no.evidence', attemptId: 'missing-1' }));
    expect(plain.allowed).toBe(false);
    expect(plain.reason).toBe('missing-evidence');
    expect(plain.explanation.snapshot).toBeUndefined();

    const pinned = await quota.admit(
      request({ scope: 'no.evidence', attemptId: 'missing-pinned', pinned: true }),
    );
    expect(pinned.allowed).toBe(false);
    expect(pinned.reason).toBe('missing-evidence');
    expect(pinned.explanation.pinned).toBe(true);
    expect(await counter('no.evidence')).toBeUndefined();
  });

  test('an expired snapshot is not evidence', async () => {
    await quota.recordSnapshot(
      snapshot({
        scope: 'expired',
        observedAt: '2026-12-16T05:00:00.000Z',
        expiresAt: '2026-12-16T06:00:00.000Z',
        revision: 'expired-1',
      }),
    );
    const decision = await quota.admit(request({ scope: 'expired', attemptId: 'expired-1' }));
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('stale-evidence');
    expect(decision.explanation.snapshot?.expiresAt).toBe('2026-12-16T06:00:00.000Z');
    expect((await counter('expired'))?.reserved ?? 0).toBe(0);
  });

  test('incompatible units and windows are refused', async () => {
    await quota.recordSnapshot(snapshot({ scope: 'unit.window', revision: 'unit-window-1' }));
    const unit = await quota.admit(
      request({ scope: 'unit.window', unit: 'requests', attemptId: 'unit-1' }),
    );
    expect(unit.allowed).toBe(false);
    expect(unit.reason).toBe('unit-mismatch');

    const window = await quota.admit(
      request({
        scope: 'unit.window',
        window: { kind: 'rolling', durationSeconds: 3600 },
        attemptId: 'window-1',
      }),
    );
    expect(window.allowed).toBe(false);
    expect(window.reason).toBe('window-mismatch');
  });

  test('a fresh Provider baseline limits admission before an explicit reconcile', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'baseline', limit: 100, used: 90, revision: 'baseline-1' }),
    );
    const decision = await quota.admit(
      request({ scope: 'baseline', amount: 20, attemptId: 'baseline-1' }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('insufficient');
    expect(await counter('baseline')).toMatchObject({ used: 90, reserved: 0 });
  });

  test('two requests racing one reservation: one hold wins', async () => {
    await quota.recordSnapshot(snapshot({ scope: 'race', limit: 10, used: 0, revision: 'race-1' }));
    const [first, second] = await Promise.all([
      quota.admit(request({ scope: 'race', amount: 8, attemptId: 'race-a' })),
      quota.admit(request({ scope: 'race', amount: 8, attemptId: 'race-b' })),
    ]);
    const decisions = [first, second];
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(1);
    expect(decisions.filter((decision) => decision.reason === 'insufficient')).toHaveLength(1);
    expect(await counter('race')).toMatchObject({ capacity: 10, used: 0, reserved: 8 });
  });

  test('a stress run never oversubscribes the guarded counter', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'stress', limit: 10, used: 0, revision: 'stress-1' }),
    );
    const decisions = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        quota.admit(request({ scope: 'stress', amount: 3, attemptId: `stress-${index}` })),
      ),
    );
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(3);
    const held = await counter('stress');
    expect(held).toMatchObject({ capacity: 10, used: 0, reserved: 9 });
    expect(held!.reserved).toBeLessThanOrEqual(held!.capacity);
  });

  test('accounts sharing one entitlement share one ledger', async () => {
    const shared = {
      scope: 'context7:ai:teamspace',
      metric: 'requests',
      unit: 'requests' as const,
    };
    await quota.recordSnapshot(snapshot({ ...shared, source: 'account-a', revision: 'a-1' }));
    await quota.recordSnapshot(snapshot({ ...shared, source: 'account-b', revision: 'b-1' }));
    const first = await quota.admit(request({ ...shared, amount: 3, attemptId: 'shared-a' }));
    const second = await quota.admit(request({ ...shared, amount: 4, attemptId: 'shared-b' }));
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(second.explanation.remainingBefore).toBe(first.explanation.remainingAfter);
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ count: string }>(
        'SELECT count(*)::int AS count FROM quota_counters WHERE workspace_id = $1 AND scope = $2',
        [WORKSPACE_A, shared.scope],
      ),
    );
    expect(Number(rows[0]!.count)).toBe(1);
    expect(await counter(shared.scope)).toMatchObject({ reserved: 7 });
  });

  test('a repeated attempt replays its hold instead of reserving twice', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'replay', limit: 10, used: 0, revision: 'replay-1' }),
    );
    const first = await quota.admit(request({ scope: 'replay', amount: 4, attemptId: 'replay-1' }));
    const second = await quota.admit(
      request({ scope: 'replay', amount: 4, attemptId: 'replay-1' }),
    );
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(second.replayed).toBe(true);
    expect(second.reservationId).toBe(first.reservationId!);
    expect(await counter('replay')).toMatchObject({ used: 0, reserved: 4 });
  });

  test('an ambiguous upstream result keeps the hold until evidence settles it', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'ambiguous', limit: 10, used: 0, revision: 'ambiguous-1' }),
    );
    const admitted = await quota.admit(
      request({ scope: 'ambiguous', amount: 4, attemptId: 'ambiguous-1' }),
    );
    expect(admitted.allowed).toBe(true);

    const first = await quota.ambiguous({
      workspaceId: WORKSPACE_A,
      attemptId: 'ambiguous-1',
      dispatchId: 'dispatch-1',
    });
    expect(first).toMatchObject({ status: 'ambiguous', held: true, replayed: false });
    expect(await counter('ambiguous')).toMatchObject({ used: 0, reserved: 4 });

    const second = await quota.ambiguous({
      workspaceId: WORKSPACE_A,
      attemptId: 'ambiguous-1',
      dispatchId: 'dispatch-1',
    });
    expect(second).toMatchObject({ status: 'ambiguous', held: true, replayed: true });
    const explanation = await quota.explain(WORKSPACE_A, 'ambiguous-1');
    expect(explanation?.ledger.filter((entry) => entry.kind === 'ambiguous')).toHaveLength(1);

    const settled = await quota.confirm({
      workspaceId: WORKSPACE_A,
      attemptId: 'ambiguous-1',
      actual: 3,
    });
    expect(settled).toMatchObject({ status: 'confirmed', actual: 3, replayed: false });
    expect(await counter('ambiguous')).toMatchObject({ used: 3, reserved: 0 });
    expect(
      await quota.confirm({
        workspaceId: WORKSPACE_A,
        attemptId: 'ambiguous-1',
        actual: 3,
      }),
    ).toMatchObject({ status: 'confirmed', replayed: true });
    expect(
      await quota.release({
        workspaceId: WORKSPACE_A,
        attemptId: 'ambiguous-1',
      }),
    ).toMatchObject({ status: 'conflict', existing: 'confirmed' });
  });

  test('reconciliation raises usage from newer evidence and records lower drift', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'reconcile', limit: 100, used: 10, revision: 'reconcile-1' }),
    );
    await quota.admit(request({ scope: 'reconcile', amount: 5, attemptId: 'reconcile-1' }));
    const raised = await quota.reconcile(
      snapshot({
        scope: 'reconcile',
        limit: 100,
        used: 50,
        observedAt: '2026-12-16T08:05:00.000Z',
        expiresAt: '2026-12-16T09:05:00.000Z',
        revision: 'reconcile-2',
      }),
    );
    expect(raised).toMatchObject({ applied: true, drift: 0, used: 50 });
    expect(await counter('reconcile')).toMatchObject({ used: 50, reserved: 5 });

    const lowered = await quota.reconcile(
      snapshot({
        scope: 'reconcile',
        limit: 100,
        used: 20,
        observedAt: '2026-12-16T08:10:00.000Z',
        expiresAt: '2026-12-16T09:10:00.000Z',
        revision: 'reconcile-3',
      }),
    );
    expect(lowered).toMatchObject({ applied: true, drift: 30, used: 50 });
    expect(await counter('reconcile')).toMatchObject({ used: 50, reserved: 5 });

    const older = await quota.reconcile(
      snapshot({
        scope: 'reconcile',
        limit: 100,
        used: 90,
        observedAt: '2026-12-16T08:01:00.000Z',
        expiresAt: '2026-12-16T09:01:00.000Z',
        revision: 'reconcile-4',
      }),
    );
    expect(older).toMatchObject({ applied: false, reason: 'older-evidence' });
    expect(await counter('reconcile')).toMatchObject({ used: 50, reserved: 5 });
  });

  test('every decision is explained and audited', async () => {
    await quota.recordSnapshot(
      snapshot({ scope: 'explain', limit: 10, used: 0, revision: 'explain-1' }),
    );
    const allowed = await quota.admit(
      request({ scope: 'explain', amount: 3, attemptId: 'explain-allowed' }),
    );
    const denied = await quota.admit(
      request({ scope: 'explain', amount: 30, attemptId: 'explain-denied' }),
    );
    expect(allowed.explanation).toMatchObject({
      reason: 'allowed',
      remainingBefore: 10,
      remainingAfter: 7,
    });
    expect(denied.explanation).toMatchObject({ reason: 'insufficient', remainingAfter: 7 });
    const events = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ action: string; event_key: string }>(
        `SELECT action, event_key FROM audit_events
          WHERE workspace_id = $1 AND event_key LIKE 'quota.admission:%'
          ORDER BY id`,
        [WORKSPACE_A],
      ),
    );
    expect(events.some((event) => event.action === 'quota.admitted')).toBe(true);
    expect(events.some((event) => event.action === 'quota.denied')).toBe(true);
  });
});
