import { describe, expect, test } from 'bun:test';
import type { AnalyticsCollector, QuotaObservation, QuotaReport } from '@ostia/contracts';
import type { ScopeEligibility } from '../routing/router';
import {
  chartReasonFor,
  coverageFor,
  decorateScopes,
  scopeReasonFor,
  summarize,
} from './analytics-coverage';

const scope = (overrides: Partial<QuotaReport> = {}): QuotaReport => ({
  provider: 'cloudflare',
  account: 'default',
  capability: 'search',
  headroomPercent: null,
  usage: null,
  headroom: 0,
  unknown: true,
  ...overrides,
});

const route = (overrides: Partial<ScopeEligibility> = {}): ScopeEligibility => ({
  configured: true,
  eligibility: [{ operation: 'act', eligible: true, reason: 'ready' }],
  ...overrides,
});

const sample = (headroomPercent: number | null, observedAt = 'x'): QuotaObservation => ({
  observedAt,
  headroomPercent,
  used: null,
  limit: null,
});

const collector = (overrides: Partial<AnalyticsCollector> = {}): AnalyticsCollector => ({
  lastAttemptAt: '2026-01-01T00:00:00.000Z',
  lastSuccessAt: '2026-01-01T00:00:00.000Z',
  lastErrorAt: null,
  lastError: null,
  ...overrides,
});

describe('coverageFor', () => {
  test('missing credentials block the scope first', () => {
    const coverage = coverageFor({
      scope: scope(),
      samples: [],
      collector: null,
      route: route({
        configured: false,
        eligibility: [{ operation: 'act', eligible: false, reason: 'no-credentials' }],
      }),
    });
    expect(coverage).toMatchObject({
      status: 'blocked',
      reason: 'no-credentials',
      configured: false,
    });
  });

  test('an unmeasured scope names a collector that never ran', () => {
    expect(
      coverageFor({ scope: scope(), samples: [], collector: null, route: route() }),
    ).toMatchObject({ status: 'unmeasured', reason: 'collector-not-run' });
  });

  test('an unmeasured scope names the collector error', () => {
    expect(
      coverageFor({
        scope: scope(),
        samples: [],
        collector: collector({ lastError: 'refresh failed' }),
        route: route(),
      }),
    ).toMatchObject({ status: 'unmeasured', reason: 'collector-error' });
  });

  test('a measurement outside the range is no data in range, not no allowance', () => {
    expect(
      coverageFor({
        scope: scope({
          measurement: {
            source: 'provider',
            observedAt: '2025-12-31T00:00:00.000Z',
            expiresAt: '2026-01-31T00:00:00.000Z',
            resetsAt: null,
            metrics: [],
          },
        }),
        samples: [],
        collector: collector(),
        route: route(),
      }),
    ).toMatchObject({ status: 'unmeasured', reason: 'no-data-in-range' });
  });

  test('a measured scope with an eligible operation is ready', () => {
    expect(
      coverageFor({
        scope: scope({ headroomPercent: 50, unknown: false }),
        samples: [],
        collector: collector(),
        route: route(),
      }),
    ).toMatchObject({ status: 'ready', reason: 'ready' });
  });

  test('the free allowance guard blocks every account of a capability', () => {
    expect(
      coverageFor({
        scope: scope({ headroomPercent: 0, unknown: false }),
        samples: [],
        collector: collector(),
        route: route({
          eligibility: [{ operation: 'act', eligible: false, reason: 'free-allowance-guard' }],
        }),
      }),
    ).toMatchObject({ status: 'blocked', reason: 'free-allowance-guard' });
  });
});

describe('scopeReasonFor', () => {
  test('names missing credentials before anything else', () => {
    expect(
      scopeReasonFor({
        scope: scope({ headroomPercent: 80, unknown: false }),
        collector: null,
        route: route({ configured: false }),
      }),
    ).toEqual({ status: 'blocked', reason: 'no-credentials' });
  });

  test('names the collector that never ran for an unmeasured scope', () => {
    expect(scopeReasonFor({ scope: scope(), collector: null, route: route() })).toEqual({
      status: 'unmeasured',
      reason: 'collector-not-run',
    });
  });

  test('names the collector error', () => {
    expect(
      scopeReasonFor({
        scope: scope(),
        collector: collector({ lastError: 'refresh failed' }),
        route: route(),
      }),
    ).toEqual({ status: 'unmeasured', reason: 'collector-error' });
  });

  test('an unknown allowance with no provider answer is unmeasured', () => {
    expect(scopeReasonFor({ scope: scope(), collector: collector(), route: route() })).toEqual({
      status: 'unmeasured',
      reason: 'no-verified-allowance',
    });
  });

  test('zero headroom is exhausted', () => {
    expect(
      scopeReasonFor({
        scope: scope({ headroomPercent: 0, unknown: false }),
        collector: collector(),
        route: route(),
      }),
    ).toEqual({ status: 'blocked', reason: 'allowance-exhausted' });
  });

  test('a measured scope with an eligible operation is ready', () => {
    expect(
      scopeReasonFor({
        scope: scope({ headroomPercent: 40, unknown: false }),
        collector: collector(),
        route: route(),
      }),
    ).toEqual({ status: 'ready', reason: 'ready' });
  });
});

describe('decorateScopes', () => {
  test('attaches the shared reason and configured flag to every report', () => {
    const [configured, unconfigured] = decorateScopes(
      [
        scope({ account: 'work', headroomPercent: 40, unknown: false }),
        scope({ account: 'default' }),
      ],
      {
        collector: collector(),
        eligibility: new Map([
          ['cloudflare:work:search', route({ configured: true })],
          [
            'cloudflare:default:search',
            route({
              configured: false,
              eligibility: [{ operation: 'act', eligible: false, reason: 'no-credentials' }],
            }),
          ],
        ]),
      },
    );
    expect(configured).toMatchObject({ configured: true, reason: 'ready' });
    expect(unconfigured).toMatchObject({ configured: false, reason: 'no-credentials' });
  });

  test('a scope the router did not answer for is reported unconfigured', () => {
    const [report] = decorateScopes([scope()], {
      collector: null,
      eligibility: new Map(),
    });
    expect(report).toMatchObject({ configured: false, reason: 'no-credentials' });
  });
});

describe('summarize', () => {
  test('counts statuses and scopes measured in range', () => {
    const rows = [
      {
        coverage: coverageFor({
          scope: scope({ headroomPercent: 50, unknown: false }),
          samples: [sample(50)],
          collector: collector(),
          route: route(),
        }),
      },
      { coverage: coverageFor({ scope: scope(), samples: [], collector: null, route: route() }) },
      {
        coverage: coverageFor({
          scope: scope({ headroomPercent: 0, unknown: false }),
          samples: [],
          collector: collector(),
          route: route({
            eligibility: [{ operation: 'act', eligible: false, reason: 'allowance-exhausted' }],
          }),
        }),
      },
    ];
    expect(summarize(rows)).toEqual({ ready: 1, blocked: 1, unmeasured: 1, measured: 1, total: 3 });
  });
});

describe('chartReasonFor', () => {
  const row = (
    overrides: {
      samples?: QuotaObservation[];
      coverage?: Partial<ReturnType<typeof coverageFor>>;
    } = {},
  ) => {
    const samples = overrides.samples ?? [];
    return {
      samples,
      coverage: {
        ...coverageFor({ scope: scope(), samples, collector: null, route: route() }),
        ...overrides.coverage,
      },
    };
  };

  test('a point with headroom means the chart has data', () => {
    expect(chartReasonFor([row({ samples: [sample(20)] })], null)).toBeNull();
  });

  test('a collector error outranks the other causes', () => {
    expect(
      chartReasonFor(
        [row({ coverage: { configured: false } })],
        collector({ lastError: 'refresh failed' }),
      ),
    ).toBe('collector-error');
  });

  test('every unconfigured scope names missing credentials', () => {
    expect(chartReasonFor([row({ coverage: { configured: false } })], collector())).toBe(
      'no-credentials',
    );
  });

  test('a measurement outside the range is no data in range', () => {
    expect(
      chartReasonFor(
        [row({ coverage: { lastMeasuredAt: '2025-12-31T00:00:00.000Z' } })],
        collector(),
      ),
    ).toBe('no-data-in-range');
  });
});
