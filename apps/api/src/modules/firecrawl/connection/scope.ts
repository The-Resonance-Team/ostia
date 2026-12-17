import { FirecrawlConnectionError } from './errors';

/** Firecrawl API keys are opaque; only their length and shape are checked. */
export function readFirecrawlApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new FirecrawlConnectionError('Enter the Firecrawl API key.');
  return value.trim();
}

/**
 * What an upstream answer proved about a team's allowance.
 *
 * The credit-usage answer has no team identity at all, so ordinary evidence
 * is empty. A separate pool needs both a verified team id and an answer that
 * says the team's allowance is its own.
 */
export type FirecrawlPoolEvidence = {
  readonly teamId?: string;
  /** A plan window the team id was verified in. */
  readonly planWindow?: { readonly startsAt: string; readonly endsAt: string };
  /** An upstream answer that explicitly proves a separate team allowance. */
  readonly verifiedSeparateEntitlement?: boolean;
};

/** The pool one credential spends from; credentials sharing a scope share a ledger. */
export type FirecrawlPool = {
  readonly scope: string;
  readonly shared: boolean;
  readonly reason: string;
};

/** The conservative pool every Firecrawl credential shares by default. */
export const FIRECRAWL_CONSERVATIVE_POOL = 'primary:firecrawl:search';

/**
 * The Firecrawl pool scope.
 *
 * Firecrawl's credit answer carries the team's credits but not a team
 * identity, so two keys cannot be proven to spend separate allowances. The
 * conservative answer is one pool per Provider: every credential shares it
 * until an upstream answer proves a separate entitlement.
 */
export function firecrawlPoolScope(evidence: FirecrawlPoolEvidence = {}): FirecrawlPool {
  const teamId = evidence.teamId;
  if (
    evidence.verifiedSeparateEntitlement === true &&
    typeof teamId === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/u.test(teamId)
  ) {
    return {
      scope: `firecrawl:team:${teamId}`,
      shared: true,
      reason: `Firecrawl verified team ${teamId} has its own allowance.`,
    };
  }
  return {
    scope: FIRECRAWL_CONSERVATIVE_POOL,
    shared: true,
    reason:
      'Firecrawl credit usage carries no verified team identity, so every credential shares one conservative pool.',
  };
}
