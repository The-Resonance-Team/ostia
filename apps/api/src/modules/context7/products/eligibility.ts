import type { Context7UsageReport, RouteEligibility } from '@ostia/contracts';
import { context7Replay } from '../connection/errors';

/**
 * Whether the documentation operation can route on this Account right now.
 *
 * An unverified teamspace has no ledger, and an unmeasured allowance is never
 * ready; the same vocabulary Analytics and Overview render.
 */
export function context7Eligibility(report: Context7UsageReport | undefined): RouteEligibility {
  if (!report) return { operation: 'act', eligible: false, reason: 'no-credentials' };
  if (report.ledger === null || !report.measured || report.headroomPercent === null)
    return { operation: 'act', eligible: false, reason: 'no-verified-allowance' };
  if (report.headroomPercent <= 0)
    return { operation: 'act', eligible: false, reason: 'allowance-exhausted' };
  return { operation: 'act', eligible: true, reason: 'ready' };
}

/** One credential that could serve a documentation search, with its ledger. */
export type Context7RouteCandidate = {
  readonly account: string;
  readonly ledger: string;
  readonly headroomPercent: number | null;
};

/** What one failed dispatch leaves for the next attempt. */
export type Context7FallbackPlan = {
  readonly candidates: readonly Context7RouteCandidate[];
  readonly replay: 'allowed' | 'blocked';
  readonly reason: string;
  /** True when the shared ledger must be marked exhausted before the next attempt. */
  readonly markLedgerExhausted: boolean;
};

/**
 * Plan the next attempt after a Context7 failure.
 *
 * Two credentials in one verified teamspace share one ledger, so a second
 * credential in the same ledger is not a fallback after a 429. An ambiguous
 * failure ends the attempt with no candidate for reconciliation.
 */
export function context7Fallback(
  candidates: readonly Context7RouteCandidate[],
  error: unknown,
  tried: readonly Context7RouteCandidate[] = [],
): Context7FallbackPlan {
  const decision = context7Replay(error);
  if (decision.action === 'stop')
    return {
      candidates: [],
      replay: 'blocked',
      reason: decision.reason,
      markLedgerExhausted: false,
    };
  const triedAccounts = new Set(tried.map(({ account }) => account));
  const exhaustedLedgers = new Set(tried.map(({ ledger }) => ledger));
  const remaining = candidates
    .filter(
      (candidate) =>
        !triedAccounts.has(candidate.account) &&
        !exhaustedLedgers.has(candidate.ledger) &&
        candidate.headroomPercent !== null &&
        candidate.headroomPercent > 0,
    )
    .sort((a, b) => (b.headroomPercent ?? 0) - (a.headroomPercent ?? 0));
  return {
    candidates: remaining,
    replay: remaining.length ? 'allowed' : 'blocked',
    reason: remaining.length
      ? decision.reason
      : 'No separate verified teamspace remains; the shared ledger is exhausted.',
    markLedgerExhausted: decision.markLedgerExhausted,
  };
}
