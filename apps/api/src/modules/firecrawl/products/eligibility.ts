import type { FirecrawlCreditReport, RouteEligibility } from '@ostia/contracts';
import { firecrawlReplay } from '../connection/errors';

/**
 * Whether the search operation can route on this Account right now.
 *
 * The same vocabulary Analytics and Overview render: an unmeasured allowance
 * is never ready, and an exhausted one is blocked rather than guessed.
 */
export function firecrawlEligibility(report: FirecrawlCreditReport | undefined): RouteEligibility {
  if (!report) return { operation: 'act', eligible: false, reason: 'no-credentials' };
  if (!report.measured || report.headroomPercent === null)
    return { operation: 'act', eligible: false, reason: 'no-verified-allowance' };
  if (report.headroomPercent <= 0)
    return { operation: 'act', eligible: false, reason: 'allowance-exhausted' };
  return { operation: 'act', eligible: true, reason: 'ready' };
}

/** One credential that could serve a search, with the pool it spends. */
export type FirecrawlRouteCandidate = {
  readonly account: string;
  readonly pool: string;
  readonly headroomPercent: number | null;
};

/** What one failed dispatch leaves for the next attempt. */
export type FirecrawlFallbackPlan = {
  readonly candidates: readonly FirecrawlRouteCandidate[];
  readonly replay: 'allowed' | 'blocked';
  readonly reason: string;
  /** True when the shared pool must be marked exhausted before the next attempt. */
  readonly markPoolExhausted: boolean;
};

/**
 * Plan the next attempt after a Firecrawl failure.
 *
 * A 429 is replayed only on a different proven pool: because the ordinary
 * scope shares one pool, a second credential in it is not a fallback. Any
 * ambiguous failure ends the attempt with no candidate, so an unknown effect
 * is reconciled instead of repeated.
 */
export function firecrawlFallback(
  candidates: readonly FirecrawlRouteCandidate[],
  error: unknown,
  tried: readonly FirecrawlRouteCandidate[] = [],
): FirecrawlFallbackPlan {
  const decision = firecrawlReplay(error);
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
