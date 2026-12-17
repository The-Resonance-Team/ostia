import type { ResendUsage, ResendUsageMetric, ResendUsageReport } from '@ostia/contracts';

/** The free plan's limits, as the reviewed allowance rules state them. */
export const RESEND_FREE_LIMITS = { daily: 100, monthly: 3_000 } as const;

/** How long one usage answer stays usable without a new one. */
export const RESEND_STALE_AFTER_MS = 30 * 60_000;

export const RESEND_USAGE_SOURCE = 'https://resend.com/docs/api-reference/usage/retrieve-usage';

/** One verified pair of Resend windows. */
export type ResendMeasurement = {
  readonly metrics: readonly ResendUsageMetric[];
  readonly source: string;
  readonly cutoff: number;
  readonly expiresAt: number;
};

/** Why a usage answer is not a verified free-plan measurement. */
export function resendUnmeasuredReason(payload: ResendUsage | null | undefined): string {
  if (!payload?.emails) return 'Resend returned no usage windows.';
  for (const [window, limit] of Object.entries(RESEND_FREE_LIMITS)) {
    const usage = payload.emails[window];
    if (!usage) return `Resend returned no ${window} window.`;
    if (usage.limit !== limit) return `The Resend ${window} limit is not the verified free limit.`;
    if (
      typeof usage.used !== 'number' ||
      !Number.isSafeInteger(usage.used) ||
      usage.used < 0 ||
      usage.used > limit
    )
      return `The Resend ${window} usage is unreadable.`;
    if (!Number.isFinite(Date.parse(usage.resets_at ?? '')))
      return `The Resend ${window} window end is unreadable.`;
  }
  return 'The Resend usage windows are not live.';
}

/**
 * Verify Resend's free email allowance for the daily and monthly windows.
 *
 * A measurement needs both windows at their reviewed limits, readable
 * counters and window ends in the future; one unverified window makes the
 * whole answer unmeasured, so the router never admits on half a pair.
 */
export function resendEvidence(
  payload: ResendUsage | null | undefined,
  cutoff: number,
): ResendMeasurement | undefined {
  if (!payload?.emails) return undefined;
  const metrics: ResendUsageMetric[] = [];
  let earliestEnd = Number.POSITIVE_INFINITY;
  for (const [window, limit] of Object.entries(RESEND_FREE_LIMITS)) {
    const usage = payload.emails[window];
    const windowEnd = Date.parse(usage?.resets_at ?? '');
    if (
      usage?.limit !== limit ||
      typeof usage.used !== 'number' ||
      !Number.isSafeInteger(usage.used) ||
      usage.used < 0 ||
      usage.used > limit ||
      !(windowEnd > cutoff)
    )
      return undefined;
    earliestEnd = Math.min(earliestEnd, windowEnd);
    metrics.push({
      metric: window === 'daily' ? 'email-daily' : 'email-monthly',
      limit,
      used: usage.used,
      remaining: limit - usage.used,
      headroomPercent: Math.round(((limit - usage.used) / limit) * 1_000) / 10,
      windowEndsAt: new Date(windowEnd).toISOString(),
    });
  }
  return {
    metrics,
    source: RESEND_USAGE_SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + RESEND_STALE_AFTER_MS, earliestEnd),
  };
}

/** The lowest of the daily and monthly headroom; null when unmeasured. */
export function resendHeadroom(measurement: ResendMeasurement | undefined): number | null {
  if (!measurement) return null;
  return Math.min(...measurement.metrics.map(({ headroomPercent }) => headroomPercent));
}

/** One Account's usage report: a verified pair or an explained gap. */
export function resendUsageReport(
  account: string,
  payload: ResendUsage | null | undefined,
  cutoff: number,
): ResendUsageReport {
  const measurement = resendEvidence(payload, cutoff);
  if (!measurement)
    return {
      account,
      measured: false,
      metrics: [],
      headroomPercent: null,
      reason: resendUnmeasuredReason(payload),
      collectedAt: new Date(cutoff).toISOString(),
    };
  return {
    account,
    measured: true,
    metrics: measurement.metrics,
    headroomPercent: resendHeadroom(measurement),
    collectedAt: new Date(cutoff).toISOString(),
  };
}
