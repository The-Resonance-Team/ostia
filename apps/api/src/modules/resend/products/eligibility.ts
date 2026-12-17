import type { ResendUsageReport, RouteEligibility } from '@ostia/contracts';
import { resendReplay } from '../connection/errors';

/**
 * The conservative Resend pool.
 *
 * The usage answer carries counters for one key but no verified team
 * identity, so two keys cannot be proven to have independent pools. The
 * balanced email Flow stays disabled until they can.
 */
export const RESEND_CONSERVATIVE_POOL = 'primary:resend:notifications';

/** Whether the notify operation can route on this Account right now. */
export function resendEligibility(report: ResendUsageReport | undefined): RouteEligibility {
  if (!report) return { operation: 'notify', eligible: false, reason: 'no-credentials' };
  if (!report.measured || report.headroomPercent === null)
    return { operation: 'notify', eligible: false, reason: 'no-verified-allowance' };
  if (report.headroomPercent <= 0)
    return { operation: 'notify', eligible: false, reason: 'allowance-exhausted' };
  return { operation: 'notify', eligible: true, reason: 'ready' };
}

/** One credential that could send, with the pool it spends. */
export type ResendRouteCandidate = {
  readonly account: string;
  readonly pool: string;
  readonly headroomPercent: number | null;
};

/** What one failed send leaves for the next attempt. */
export type ResendFallbackPlan = {
  readonly candidates: readonly ResendRouteCandidate[];
  readonly replay: 'allowed' | 'blocked';
  readonly reason: string;
  readonly markPoolExhausted: boolean;
};

/**
 * Plan the next attempt after a Resend failure.
 *
 * A 429 may retry only on a proven separate pool; the conservative scope is
 * one pool, so another credential in it is not a fallback. Any ambiguous
 * failure ends the attempt for reconciliation.
 */
export function resendFallback(
  candidates: readonly ResendRouteCandidate[],
  error: unknown,
  tried: readonly ResendRouteCandidate[] = [],
): ResendFallbackPlan {
  const decision = resendReplay(error);
  if (decision.action === 'stop')
    return {
      candidates: [],
      replay: 'blocked',
      reason: decision.reason,
      markPoolExhausted: false,
    };
  const triedAccounts = new Set(tried.map(({ account }) => account));
  const exhaustedPools = new Set(tried.map(({ pool }) => pool));
  const remaining = candidates
    .filter(
      (candidate) =>
        !triedAccounts.has(candidate.account) &&
        !exhaustedPools.has(candidate.pool) &&
        candidate.headroomPercent !== null &&
        candidate.headroomPercent > 0,
    )
    .sort((a, b) => (b.headroomPercent ?? 0) - (a.headroomPercent ?? 0));
  return {
    candidates: remaining,
    replay: remaining.length ? 'allowed' : 'blocked',
    reason: remaining.length
      ? decision.reason
      : 'No separate verified pool remains; the shared pool is exhausted.',
    markPoolExhausted: decision.markPoolExhausted,
  };
}
