import { describe, expect, test } from 'bun:test';
import type { QuotaWindow } from '../platform/quota/quota-contract';
import {
  buildReport,
  buildScope,
  chartReasonFor,
  collectorState,
  derivedUsed,
  freshAt,
  scopeJudgement,
  summarize,
  type CollectorRun,
  type ScopeEvidence,
  type StoredCounter,
  type StoredSnapshot,
} from './coverage';

const NOW = Date.parse('2026-12-16T08:00:00.000Z');
const MONTH: QuotaWindow = {
  kind: 'fixed',
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
};

function snapshot(overrides: Partial<StoredSnapshot> = {}): StoredSnapshot {
  return {
    scope: 'resend:notifications:default',
    metric: 'emails',
    unit: 'emails',
    window: MONTH,
    limit: 100,
    used: 20,
    observedAt: '2026-12-16T07:00:00.000Z',
    receivedAt: '2026-12-16T07:00:05.000Z',
    expiresAt: '2026-12-16T09:00:00.000Z',
    source: 'collector:resend',
    revision: 'rev-1',
    ...overrides,
  };
}

function counter(overrides: Partial<StoredCounter> = {}): StoredCounter {
  return {
    scope: 'resend:notifications:default',
    metric: 'emails',
    windowKey: 'fixed:2026-12-01T00:00:00.000Z..2027-01-01T00:00:00.000Z',
    capacity: 100,
    used: 20,
    reserved: 0,
    ...overrides,
  };
}

function evidence(overrides: Partial<ScopeEvidence> = {}): ScopeEvidence {
  return {
    identity: { provider: 'resend', capability: 'notifications', account: 'default' },
    configured: true,
    latest: [snapshot()],
    samples: [snapshot()],
    counters: [counter()],
    collector: {
      lastAttemptAt: '2026-12-16T07:00:05.000Z',
      lastSuccessAt: '2026-12-16T07:00:05.000Z',
      lastErrorAt: null,
      lastError: null,
    },
    ...overrides,
  };
}

describe('freshness', () => {
  test('a fresh measurement is fresh until its expiry', () => {
    expect(freshAt('2026-12-16T07:00:00.000Z', '2026-12-16T09:00:00.000Z', NOW)).toBe(true);
    expect(freshAt('2026-12-16T07:00:00.000Z', '2026-12-16T08:00:00.000Z', NOW)).toBe(false);
  });

  test('a future observation is only trusted inside the clock skew', () => {
    expect(freshAt('2026-12-16T08:00:30.000Z', '2026-12-16T09:00:00.000Z', NOW)).toBe(true);
    expect(freshAt('2026-12-16T09:00:00.000Z', '2026-12-16T10:00:00.000Z', NOW)).toBe(false);
  });

  test('unparsable timestamps are stale, never fresh', () => {
    expect(freshAt('not-a-date', '2026-12-16T09:00:00.000Z', NOW)).toBe(false);
  });
});

describe('scope judgement', () => {
  const judge = (overrides: Partial<Parameters<typeof scopeJudgement>[0]> = {}) =>
    scopeJudgement({
      configured: true,
      latest: [snapshot()],
      collector: null,
      provider: 'resend',
      now: NOW,
      ...overrides,
    });

  test('a fresh measurement is ready', () => {
    expect(judge()).toEqual({ status: 'ready', reason: 'ready' });
  });

  test('missing credentials are blocked, not unmeasured', () => {
    expect(judge({ configured: false, latest: [] })).toEqual({
      status: 'blocked',
      reason: 'no-credentials',
    });
  });

  test('no measurement distinguishes never ran from ran and failed', () => {
    expect(judge({ latest: [] })).toEqual({ status: 'unmeasured', reason: 'collector-not-run' });
    expect(
      judge({
        latest: [],
        collector: {
          lastAttemptAt: '2026-12-16T07:00:00.000Z',
          lastSuccessAt: null,
          lastErrorAt: '2026-12-16T07:00:00.000Z',
          lastError: 'upstream 500',
        },
      }),
    ).toEqual({ status: 'unmeasured', reason: 'collector-error' });
  });

  test('an expired measurement is stale, not unmeasured', () => {
    expect(judge({ latest: [snapshot({ expiresAt: '2026-12-16T07:30:00.000Z' })] })).toEqual({
      status: 'unmeasured',
      reason: 'stale-allowance',
    });
  });

  test('a measurement whose window ended is stale', () => {
    expect(
      judge({
        latest: [
          snapshot({
            window: {
              kind: 'fixed',
              startsAt: '2026-12-01T00:00:00.000Z',
              endsAt: '2026-12-16T07:00:00.000Z',
            },
          }),
        ],
      }),
    ).toEqual({ status: 'unmeasured', reason: 'stale-allowance' });
  });

  test('a pin to another Provider blocks an otherwise ready scope', () => {
    expect(judge({ pinnedTo: 'cloudflare' })).toEqual({ status: 'blocked', reason: 'outside-pin' });
    expect(judge({ pinnedTo: 'resend' })).toEqual({ status: 'ready', reason: 'ready' });
  });

  test('exhausted and low allowances are told apart', () => {
    expect(judge({ latest: [snapshot({ used: 100 })] })).toEqual({
      status: 'blocked',
      reason: 'allowance-exhausted',
    });
    expect(judge({ latest: [snapshot({ used: 90 })] })).toEqual({
      status: 'ready',
      reason: 'low-allowance',
    });
  });

  test('a zero or negative limit is exhausted, never ready', () => {
    expect(judge({ latest: [snapshot({ limit: 0, used: 0 })] })).toEqual({
      status: 'blocked',
      reason: 'allowance-exhausted',
    });
    expect(judge({ latest: [snapshot({ limit: -5, used: 0 })] })).toEqual({
      status: 'blocked',
      reason: 'allowance-exhausted',
    });
  });
});

describe('derived usage', () => {
  test('the counter adds this Control use to the Provider baseline', () => {
    expect(derivedUsed(counter({ used: 30, reserved: 5 }), 20)).toBe(35);
  });

  test('without a counter the Provider number is the only evidence', () => {
    expect(derivedUsed(undefined, 42)).toBe(42);
  });

  test('a lagging Provider read never lowers confirmed Control use', () => {
    expect(derivedUsed(counter({ used: 60 }), 20)).toBe(60);
  });
});

describe('collector state', () => {
  const run = (overrides: Partial<CollectorRun>): CollectorRun => ({
    provider: 'resend',
    capability: 'notifications',
    account: 'default',
    status: 'succeeded',
    startedAt: '2026-12-16T06:00:00.000Z',
    finishedAt: '2026-12-16T06:00:05.000Z',
    error: null,
    ...overrides,
  });

  test('no run is null: never ran is not the same as zero', () => {
    expect(collectorState([])).toBeNull();
  });

  test('the newest attempt, success and error are kept separately', () => {
    const state = collectorState([
      run({
        startedAt: '2026-12-16T07:00:00.000Z',
        finishedAt: '2026-12-16T07:00:05.000Z',
        status: 'failed',
        error: 'upstream 429',
      }),
      run({ startedAt: '2026-12-16T06:00:00.000Z', finishedAt: '2026-12-16T06:00:05.000Z' }),
    ]);
    expect(state?.lastAttemptAt).toBe('2026-12-16T07:00:00.000Z');
    expect(state?.lastSuccessAt).toBe('2026-12-16T06:00:05.000Z');
    expect(state?.lastErrorAt).toBe('2026-12-16T07:00:05.000Z');
    expect(state?.lastError).toBe('upstream 429');
  });
});

describe('one scope', () => {
  test('the table, the chart and the coverage share one judgement', () => {
    const built = buildScope(evidence(), NOW);
    expect(built.scope.reason).toBe('ready');
    expect(built.scope.headroomPercent).toBe(80);
    expect(built.coverage.status).toBe('ready');
    expect(built.coverage.freshness).toBe('fresh');
    expect(built.coverage.samplesInRange).toBe(1);
    expect(built.samples[0]?.headroomPercent).toBe(80);
  });

  test('a stale scope keeps its number out of the dashboard and says why', () => {
    const built = buildScope(
      evidence({ latest: [snapshot({ expiresAt: '2026-12-16T07:30:00.000Z' })] }),
      NOW,
    );
    expect(built.scope.headroomPercent).toBeNull();
    expect(built.scope.unknown).toBe(true);
    expect(built.scope.reason).toBe('stale-allowance');
    expect(built.coverage.freshness).toBe('stale');
  });

  test('different units stay separate metrics, each with its own window', () => {
    const built = buildScope(
      evidence({
        latest: [
          snapshot(),
          snapshot({
            metric: 'requests',
            unit: 'requests',
            limit: 10,
            used: 9,
            window: { kind: 'rolling', durationSeconds: 3600 },
            revision: 'rev-2',
          }),
        ],
        counters: [
          counter(),
          counter({ metric: 'requests', windowKey: 'rolling:3600', capacity: 10, used: 9 }),
        ],
      }),
      NOW,
    );
    expect(built.scope.measurement?.metrics.map(({ unit }) => unit)).toEqual([
      'emails',
      'requests',
    ]);
    const windows = built.scope.measurement?.metrics.map(({ window }) => window.kind);
    expect(windows).toEqual(['month', 'rolling']);
    // The binding metric is the one with the least headroom.
    expect(built.scope.headroomPercent).toBe(10);
  });

  test('drift and the reset window are carried into coverage', () => {
    const built = buildScope(
      evidence({
        drift: {
          scope: 'resend:notifications:default',
          metric: 'emails',
          expected: 30,
          providerUsed: 20,
          delta: 10,
          observedAt: '2026-12-16T07:30:00.000Z',
        },
      }),
      NOW,
    );
    expect(built.coverage.drift?.delta).toBe(10);
    expect(built.coverage.resetAt).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('summary and chart reason', () => {
  test('counts each status and the scopes with a sample in range', () => {
    const ready = buildScope(evidence(), NOW);
    const stale = buildScope(
      evidence({ latest: [snapshot({ expiresAt: '2026-12-16T07:00:00.000Z' })] }),
      NOW,
    );
    const missing = buildScope(evidence({ configured: false, latest: [], samples: [] }), NOW);
    expect(summarize([ready, stale, missing])).toEqual({
      ready: 1,
      blocked: 1,
      unmeasured: 1,
      measured: 2,
      total: 3,
    });
  });

  test('a failing collector is named before a missing one', () => {
    const stale = buildScope(
      evidence({ latest: [snapshot({ expiresAt: '2026-12-16T07:00:00.000Z' })], samples: [] }),
      NOW,
    );
    expect(
      chartReasonFor([stale], {
        lastAttemptAt: '2026-12-16T07:00:00.000Z',
        lastSuccessAt: null,
        lastErrorAt: '2026-12-16T07:00:00.000Z',
        lastError: 'upstream 500',
      }),
    ).toBe('collector-error');
    expect(chartReasonFor([stale], null)).toBe('collector-not-run');
  });

  test('a report with no scopes has no chart reason to invent', () => {
    const report = buildReport({
      from: '2026-12-08T00:00:00.000Z',
      to: '2026-12-15T00:00:00.000Z',
      collector: null,
      series: [],
    });
    expect(report.chartReason).toBeNull();
    expect(report.summary.total).toBe(0);
  });
});
