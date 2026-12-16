import type {
  AnalyticsCollector,
  AnalyticsReport,
  Capability,
  ProviderName,
  QuotaObservation,
  RouteEligibility,
  ScopeReason,
  ScopeStatus,
} from '@ostia/contracts';

export type AnalyticsSeries = AnalyticsReport['series'][number];

export const RANGE_FROM = '2026-12-08T09:00:00.000Z';
export const RANGE_TO = '2026-12-15T09:00:00.000Z';

export const readyCollector: AnalyticsCollector = {
  lastAttemptAt: '2026-12-15T08:55:00.000Z',
  lastSuccessAt: '2026-12-15T08:55:00.000Z',
  lastErrorAt: null,
  lastError: null,
};

export function sample(observedAt: string, headroomPercent: number | null): QuotaObservation {
  return { observedAt, headroomPercent, used: null, limit: null };
}

export function row(input: {
  provider: ProviderName;
  capability: Capability;
  account?: string;
  headroomPercent?: number | null;
  used?: number;
  limit?: number;
  status?: ScopeStatus;
  reason?: ScopeReason;
  eligibility?: RouteEligibility[];
  samples?: QuotaObservation[];
  lastMeasuredAt?: string | null;
  configured?: boolean;
}): AnalyticsSeries {
  const account = input.account ?? 'default';
  const headroomPercent = input.headroomPercent === undefined ? null : input.headroomPercent;
  const samples = input.samples ?? [];
  const lastMeasuredAt =
    input.lastMeasuredAt === undefined
      ? (samples.at(-1)?.observedAt ?? (headroomPercent === null ? null : RANGE_TO))
      : input.lastMeasuredAt;
  const configured = input.configured ?? true;
  const status =
    input.status ??
    (headroomPercent === null ? 'unmeasured' : headroomPercent <= 0 ? 'blocked' : 'ready');
  const reason =
    input.reason ??
    (status === 'unmeasured'
      ? 'no-verified-allowance'
      : status === 'blocked'
        ? 'allowance-exhausted'
        : 'ready');
  const usage =
    input.used === undefined || input.limit === undefined
      ? null
      : {
          used: input.used,
          limit: input.limit,
          remaining: Math.max(0, input.limit - input.used),
        };
  return {
    scope: {
      provider: input.provider,
      account,
      capability: input.capability,
      headroomPercent,
      usage,
      headroom: headroomPercent === null ? 0 : headroomPercent / 100,
      unknown: headroomPercent === null,
      ...(lastMeasuredAt === null
        ? {}
        : {
            measurement: {
              source: 'provider-api',
              observedAt: lastMeasuredAt,
              expiresAt: '2026-12-16T09:00:00.000Z',
              resetsAt: null,
              metrics: [],
            },
          }),
    },
    samples,
    coverage: {
      configured,
      status,
      reason,
      lastMeasuredAt,
      lastSampleAt: samples.at(-1)?.observedAt ?? null,
      samplesInRange: samples.length,
      eligibility:
        input.eligibility ??
        (configured
          ? [
              { operation: 'act', eligible: true, reason: 'ready' },
              { operation: 'create', eligible: true, reason: 'ready' },
            ]
          : [
              { operation: 'act', eligible: false, reason: 'no-credentials' },
              { operation: 'create', eligible: false, reason: 'no-credentials' },
            ]),
    },
  };
}

export function report(
  series: AnalyticsSeries[],
  overrides: { collector?: AnalyticsCollector | null; chartReason?: ScopeReason | null } = {},
): AnalyticsReport {
  const count = (status: ScopeStatus) =>
    series.filter((entry) => entry.coverage.status === status).length;
  const hasPoint = series.some(({ samples }) =>
    samples.some(({ headroomPercent }) => headroomPercent !== null),
  );
  return {
    from: RANGE_FROM,
    to: RANGE_TO,
    collector: overrides.collector === undefined ? readyCollector : overrides.collector,
    summary: {
      ready: count('ready'),
      blocked: count('blocked'),
      unmeasured: count('unmeasured'),
      measured: series.filter(({ coverage }) => coverage.samplesInRange > 0).length,
      total: series.length,
    },
    chartReason: hasPoint ? null : (overrides.chartReason ?? 'no-verified-allowance'),
    series,
  };
}

export const surfaces = [
  {
    provider: 'cloudflare',
    capability: 'notifications',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'cloudflare',
    capability: 'ai',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'cloudflare',
    capability: 'search',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'oracle-cloud',
    capability: 'database',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [{ kind: 'mysql', inventoryKind: 'mysql' }],
  },
  {
    provider: 'oracle-cloud',
    capability: 'compute',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'vercel',
    capability: 'compute',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'resend',
    capability: 'notifications',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'github',
    capability: 'storage',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'neon',
    capability: 'database',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'supabase',
    capability: 'database',
    account: 'default',
    configured: false,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'upstash',
    capability: 'cache',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider: 'context7',
    capability: 'search',
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
];
