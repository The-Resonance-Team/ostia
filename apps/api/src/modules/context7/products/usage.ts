import type { Context7Usage, Context7UsageReport } from '@ostia/contracts';

/** The free plan's included requests, as the reviewed allowance rule states them. */
export const CONTEXT7_FREE_PLAN_REQUESTS = 1_000;

/** How long one usage answer stays usable without a new one. */
export const CONTEXT7_STALE_AFTER_MS = 30 * 60_000;

export const CONTEXT7_USAGE_SOURCE = 'https://context7.com/docs/api-reference/usage/get-api-usage';

export type Context7Allowance = {
  readonly limit: number;
  readonly used: number;
  /** The end of the monthly window, when the answer carries a readable date. */
  readonly windowEnd?: number;
  readonly plan?: string;
};

/** Parse one usage answer; undefined when it carries no usable counter. */
export function context7Allowance(
  payload: Context7Usage | null | undefined,
): Context7Allowance | undefined {
  const limit = payload?.member?.includedInPlan;
  const used = payload?.member?.requests;
  if (
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(used) ||
    limit === undefined ||
    used === undefined ||
    limit <= 0 ||
    used < 0
  )
    return undefined;
  const windowEnd = Date.parse(payload?.usageResetsAt ?? '');
  return {
    limit,
    used,
    ...(Number.isFinite(windowEnd) ? { windowEnd } : {}),
    ...(payload?.plan === undefined ? {} : { plan: payload.plan }),
  };
}

/** One verified free-plan request measurement. */
export type Context7Measurement = {
  readonly metric: 'requests';
  readonly unit: 'requests';
  readonly limit: number;
  readonly used: number;
  readonly window: { readonly kind: 'month'; readonly endsAt: string };
  readonly source: string;
  readonly cutoff: number;
  readonly expiresAt: number;
};

/** Why a usage answer is not a verified free-plan measurement. */
export function context7UnmeasuredReason(payload: Context7Usage | null | undefined): string {
  const allowance = context7Allowance(payload);
  if (!allowance) return 'Context7 returned no usable usage counter.';
  if (allowance.plan !== 'free') return 'The Context7 plan is not the verified free plan.';
  if (allowance.limit !== CONTEXT7_FREE_PLAN_REQUESTS)
    return 'The Context7 free allowance is not the reviewed 1,000 requests.';
  if (allowance.windowEnd === undefined) return 'The Context7 monthly window is unreadable.';
  return 'The Context7 monthly window is not live.';
}

/**
 * Verify Context7's free plan answer: exactly 1,000 included requests in a
 * live monthly window. Any other plan, limit or window is unverified.
 */
export function context7Evidence(
  payload: Context7Usage | null | undefined,
  cutoff: number,
): Context7Measurement | undefined {
  const allowance = context7Allowance(payload);
  if (
    !allowance ||
    allowance.plan !== 'free' ||
    allowance.limit !== CONTEXT7_FREE_PLAN_REQUESTS ||
    allowance.windowEnd === undefined ||
    !(allowance.windowEnd > cutoff)
  )
    return undefined;
  return {
    metric: 'requests',
    unit: 'requests',
    limit: allowance.limit,
    used: allowance.used,
    window: { kind: 'month', endsAt: new Date(allowance.windowEnd).toISOString() },
    source: CONTEXT7_USAGE_SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + CONTEXT7_STALE_AFTER_MS, allowance.windowEnd),
  };
}

/** The percentage of the monthly allowance left, or null when unmeasured. */
export function context7Headroom(measurement: Context7Measurement | undefined): number | null {
  if (!measurement) return null;
  return Math.round(((measurement.limit - measurement.used) / measurement.limit) * 1_000) / 10;
}

/** One Account's usage report; the ledger scope is shared, the numbers are not copied. */
export function context7UsageReport(
  account: string,
  payload: Context7Usage | null | undefined,
  cutoff: number,
  ledger: string | null,
): Context7UsageReport {
  const measurement = context7Evidence(payload, cutoff);
  if (!measurement)
    return {
      account,
      measured: false,
      plan: 'unknown',
      limit: null,
      used: null,
      headroomPercent: null,
      windowEndsAt: null,
      ledger,
      reason: context7UnmeasuredReason(payload),
      collectedAt: new Date(cutoff).toISOString(),
    };
  return {
    account,
    measured: true,
    plan: 'free',
    limit: measurement.limit,
    used: measurement.used,
    headroomPercent: context7Headroom(measurement),
    windowEndsAt: measurement.window.endsAt,
    ledger,
    collectedAt: new Date(cutoff).toISOString(),
  };
}
