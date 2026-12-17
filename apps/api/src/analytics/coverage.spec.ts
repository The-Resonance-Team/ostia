import { describe, expect, test } from 'bun:test';
import type { ScopeEvidence, StoredSnapshot } from './coverage';
import {
  buildReport,
  buildScope,
  chartReasonFor,
  collectorState,
  derivedUsed,
  freshAt,
  scopeJudgement,
  wireWindow,
} from './coverage';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const identity = {
  provider: 'resend' as const,
  capability: 'notifications' as const,
  account: 'default',
};
const month = {
  kind: 'fixed' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
};
const collector = {
  lastAttemptAt: '2026-12-17T11:00:00.000Z',
  lastSuccessAt: '2026-12-17T11:00:00.000Z',
  lastErrorAt: null,
  lastError: null,
};

function snapshot(overrides: Partial<StoredSnapshot> = {}): StoredSnapshot {
  return {
    scope: 'resend:notifications:default',
    metric: 'email-daily',
    unit: 'emails',
    window: month,
    limit: 100,
    used: 20,
    observedAt: '2026-12-17T11:00:00.000Z',
    receivedAt: '2026-12-17T11:00:01.000Z',
    expiresAt: '2026-12-17T13:00:00.000Z',
    source: 'provider-api',
    revision: 'r1',
    ...overrides,
  };
}

function evidence(overrides: Partial<ScopeEvidence> = {}): ScopeEvidence {
  return {
    identity,
    configured: true,
    latest: [snapshot()],
    samples: [snapshot()],
    counters: [],
    collector,
    ...overrides,
  };
}

describe('coverage semantics', () => {
  test('a fresh measurement is a real allowance, not a guess', () => {
    const { scope, coverage } = buildScope(evidence(), NOW);
    expect(scope.headroomPercent).toBe(80);
    expect(scope.unknown).toBe(false);
    expect(scope.usage).toEqual({ limit: 100, used: 20, remaining: 80 });
    expect(coverage.freshness).toBe('fresh');
    expect(coverage.reason).toBe('ready');
    expect(coverage.resetAt).toBe('2027-01-01T00:00:00.000Z');
  });

  test('an expired measurement is stale, never zero', () => {
    const { scope, coverage } = buildScope(
      evidence({ latest: [snapshot({ expiresAt: '2026-12-17T11:30:00.000Z' })] }),
      NOW,
    );
    expect(scope.headroomPercent).toBeNull();
    expect(scope.unknown).toBe(true);
    expect(scope.headroom).toBe(0);
    expect(scope.usage).toBeNull();
    expect(coverage.status).toBe('unmeasured');
    expect(coverage.reason).toBe('stale-allowance');
    expect(coverage.freshness).toBe('stale');
    expect(coverage.lastMeasuredAt).toBe('2026-12-17T11:00:00.000Z');
  });

  test('a window that already ended is stale even before it expires', () => {
    const ended = {
      kind: 'fixed' as const,
      startsAt: '2026-11-01T00:00:00.000Z',
      endsAt: '2026-12-01T00:00:00.000Z',
    };
    const { scope } = buildScope(evidence({ latest: [snapshot({ window: ended })] }), NOW);
    expect(scope.unknown).toBe(true);
  });

  test('no measurement separates never-ran, failed and unknown', () => {
    const base = { configured: true, latest: [], provider: 'resend' };
    expect(scopeJudgement({ ...base, collector: null }).reason).toBe('collector-not-run');
    expect(
      scopeJudgement({ ...base, collector: { ...collector, lastError: 'HTTP 500' } }).reason,
    ).toBe('collector-error');
    expect(scopeJudgement({ ...base, collector }).reason).toBe('no-verified-allowance');
  });

  test('a missing credential is blocked, not unmeasured', () => {
    expect(
      scopeJudgement({ configured: false, latest: [], collector, provider: 'resend' }),
    ).toEqual({ status: 'blocked', reason: 'no-credentials' });
  });

  test('the routing pin explains an excluded provider', () => {
    expect(
      scopeJudgement({
        configured: true,
        latest: [snapshot()],
        collector,
        provider: 'resend',
        pinnedTo: 'neon',
      }),
    ).toEqual({ status: 'blocked', reason: 'outside-pin' });
  });

  test('derived usage adds confirmed and in-flight Control use to the provider baseline', () => {
    const counter = {
      scope: 'resend:notifications:default',
      metric: 'email-daily',
      windowKey: 'fixed:2026-12-01T00:00:00.000Z..2027-01-01T00:00:00.000Z',
      capacity: 100,
      used: 30,
      reserved: 5,
    };
    expect(derivedUsed(counter, 20)).toBe(35);
    expect(derivedUsed(undefined, 20)).toBe(20);
    const { scope } = buildScope(evidence({ counters: [counter] }), NOW);
    expect(scope.usage).toEqual({ limit: 100, used: 35, remaining: 65 });
  });

  test('a different unit is a different metric on the same scope', () => {
    const { scope } = buildScope(
      evidence({
        latest: [
          snapshot(),
          snapshot({ metric: 'email-monthly', unit: 'emails', limit: 3000, used: 300 }),
          snapshot({ metric: 'credits', unit: 'credits', limit: 10, used: 1 }),
        ],
      }),
      NOW,
    );
    expect(scope.measurement?.metrics.map((row) => row.unit)).toEqual([
      'emails',
      'emails',
      'credits',
    ]);
    expect(scope.measurement?.metrics.map((row) => row.metric)).toContain('credits');
  });

  test('the collector aggregates the newest attempt, success and error', () => {
    const state = collectorState([
      {
        provider: 'resend',
        capability: 'notifications',
        account: 'default',
        status: 'failed',
        startedAt: '2026-12-17T09:00:00.000Z',
        finishedAt: '2026-12-17T09:00:05.000Z',
        error: 'HTTP 500',
      },
      {
        provider: 'resend',
        capability: 'notifications',
        account: 'default',
        status: 'succeeded',
        startedAt: '2026-12-17T10:00:00.000Z',
        finishedAt: '2026-12-17T10:00:05.000Z',
        error: null,
      },
    ]);
    expect(state).toEqual({
      lastAttemptAt: '2026-12-17T10:00:00.000Z',
      lastSuccessAt: '2026-12-17T10:00:05.000Z',
      lastErrorAt: '2026-12-17T09:00:05.000Z',
      lastError: 'HTTP 500',
    });
    expect(collectorState([])).toBeNull();
  });

  test('drift is carried next to the allowance it explains', () => {
    const { coverage } = buildScope(
      evidence({
        drift: {
          scope: 'resend:notifications:default',
          metric: 'email-daily',
          expected: 40,
          providerUsed: 35,
          delta: -5,
          observedAt: '2026-12-17T10:30:00.000Z',
        },
      }),
      NOW,
    );
    expect(coverage.drift).toEqual({
      metric: 'email-daily',
      expected: 40,
      provider: 35,
      delta: -5,
      observedAt: '2026-12-17T10:30:00.000Z',
    });
  });

  test('the report counts every status and names why a chart is empty', () => {
    const measured = buildScope(evidence(), NOW);
    const stale = buildScope(
      evidence({
        identity: { provider: 'neon', capability: 'database', account: 'default' },
        latest: [
          snapshot({ scope: 'neon:database:default', expiresAt: '2026-12-17T11:30:00.000Z' }),
        ],
        samples: [],
      }),
      NOW,
    );
    const report = buildReport({
      from: '2026-12-10T00:00:00.000Z',
      to: '2026-12-17T00:00:00.000Z',
      collector,
      series: [measured, stale],
    });
    expect(report.summary).toEqual({ ready: 1, blocked: 0, unmeasured: 1, measured: 1, total: 2 });
    expect(report.chartReason).toBeNull();
    expect(chartReasonFor([stale], collector)).toBe('no-data-in-range');
  });

  test('freshness needs both a live expiry and a bounded observation', () => {
    expect(freshAt('2026-12-17T11:00:00.000Z', '2026-12-17T13:00:00.000Z', NOW)).toBe(true);
    expect(freshAt('2026-12-17T11:00:00.000Z', '2026-12-17T11:30:00.000Z', NOW)).toBe(false);
    expect(freshAt('2026-12-17T14:00:00.000Z', '2026-12-17T15:00:00.000Z', NOW)).toBe(false);
  });

  test('a wire window keeps exact bounds and names its display bucket', () => {
    expect(wireWindow(month, '2026-12-17T11:00:00.000Z')).toEqual({
      kind: 'month',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    });
    expect(wireWindow({ kind: 'lifetime' }, '2026-12-17T11:00:00.000Z')).toEqual({
      kind: 'lifetime',
      endsAt: null,
    });
  });
});
