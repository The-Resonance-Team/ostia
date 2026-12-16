import type {
  AnalyticsCollector,
  AnalyticsCoverage,
  AnalyticsSummary,
  QuotaObservation,
  QuotaReport,
  ScopeReason,
  ScopeStatus,
} from '@ostia/contracts';
import { quotaKey } from '../quotas/quota-counter';
import type { ScopeEligibility } from '../routing/router';

type ScopeFacts = {
  readonly scope: QuotaReport;
  readonly collector: AnalyticsCollector | null;
  readonly route: ScopeEligibility;
};

type CoverageInput = ScopeFacts & {
  readonly samples: readonly QuotaObservation[];
};

/**
 * The range-less judgement for one scope: its credentials, the router's
 * operation eligibility and the collector's last run. GET /quotas and the
 * Analytics coverage both start here, so the dashboard and the API agree on
 * the reason a scope is ready, blocked or unmeasured.
 */
export function scopeReasonFor({ scope, collector, route }: ScopeFacts): {
  status: ScopeStatus;
  reason: ScopeReason;
} {
  const blockedByAllowance = route.eligibility.some(
    ({ reason }) => reason === 'free-allowance-guard',
  );
  const outsidePin = route.eligibility.some(({ reason }) => reason === 'outside-pin');
  const supported = route.eligibility.length > 0;
  const canRoute = route.eligibility.some(({ eligible }) => eligible);
  const headroom = scope.headroomPercent;

  if (!route.configured) return { status: 'blocked', reason: 'no-credentials' };
  if (blockedByAllowance) return { status: 'blocked', reason: 'free-allowance-guard' };
  if (outsidePin) return { status: 'blocked', reason: 'outside-pin' };
  if (!supported) return { status: 'blocked', reason: 'operation-unsupported' };
  if (headroom === 0) return { status: 'blocked', reason: 'allowance-exhausted' };
  if (headroom === null)
    return {
      status: 'unmeasured',
      reason:
        collector === null
          ? 'collector-not-run'
          : collector.lastError !== null
            ? 'collector-error'
            : 'no-verified-allowance',
    };
  if (canRoute) return { status: 'ready', reason: 'ready' };
  return { status: 'blocked', reason: 'operation-unsupported' };
}

/**
 * The one-line judgement for a scope, from facts the API already has. The
 * frontend never infers a cause from a missing number.
 */
export function coverageFor({
  scope,
  samples,
  collector,
  route,
}: CoverageInput): AnalyticsCoverage {
  const lastMeasuredAt = scope.measurement?.observedAt ?? null;
  const lastSampleAt = samples.at(-1)?.observedAt ?? null;
  const judgement = scopeReasonFor({ scope, collector, route });
  // A verified measurement outside the selected window is a range fact, not
  // a missing allowance: only the range-aware caller can name it.
  const reason =
    judgement.reason === 'no-verified-allowance' && samples.length === 0 && lastMeasuredAt !== null
      ? 'no-data-in-range'
      : judgement.reason;

  return {
    configured: route.configured,
    status: judgement.status,
    reason,
    lastMeasuredAt,
    lastSampleAt,
    samplesInRange: samples.length,
    eligibility: route.eligibility,
  };
}

/**
 * Attach the shared reason and configured flag to quota reports. The caller
 * supplies the same eligibility map and collector state Analytics reads.
 */
export function decorateScopes(
  reports: readonly QuotaReport[],
  facts: {
    readonly collector: AnalyticsCollector | null;
    readonly eligibility: ReadonlyMap<string, ScopeEligibility>;
  },
): QuotaReport[] {
  return reports.map((scope) => {
    const route = facts.eligibility.get(
      quotaKey(scope.provider, scope.capability, scope.account),
    ) ?? { configured: false, eligibility: [] };
    return {
      ...scope,
      configured: route.configured,
      eligibility: route.eligibility,
      reason: scopeReasonFor({ scope, collector: facts.collector, route }).reason,
    };
  });
}

export function summarize(
  series: readonly { readonly coverage: AnalyticsCoverage }[],
): AnalyticsSummary {
  const count = (status: ScopeStatus) =>
    series.filter(({ coverage }) => coverage.status === status).length;
  return {
    ready: count('ready'),
    blocked: count('blocked'),
    unmeasured: count('unmeasured'),
    measured: series.filter(({ coverage }) => coverage.samplesInRange > 0).length,
    total: series.length,
  };
}

/**
 * Why the headroom chart has no points. The order follows what the operator
 * can act on first: a failing collector, missing credentials, a collector
 * that never ran, then a range with no observations.
 */
export function chartReasonFor(
  series: readonly {
    readonly samples: readonly QuotaObservation[];
    readonly coverage: AnalyticsCoverage;
  }[],
  collector: AnalyticsCollector | null,
): ScopeReason | null {
  if (series.some(({ samples }) => samples.some(({ headroomPercent }) => headroomPercent !== null)))
    return null;
  if (series.length === 0) return null;
  if (collector?.lastError !== null && collector?.lastError !== undefined) return 'collector-error';
  if (series.every(({ coverage }) => !coverage.configured)) return 'no-credentials';
  if (collector === null) return 'collector-not-run';
  if (
    series.some(({ coverage }) => coverage.samplesInRange === 0 && coverage.lastMeasuredAt !== null)
  )
    return 'no-data-in-range';
  return 'no-verified-allowance';
}
