import type { AccountName } from './index';

/**
 * The Firecrawl pool a credential spends from.
 *
 * Firecrawl's credit answer carries no team identity, so two API keys cannot
 * be proven to spend separate allowances. The conservative identity is one
 * pool per Provider until an upstream answer proves a separate entitlement.
 */
export type FirecrawlPool = {
  /** The stable ledger scope; credentials with the same scope share a ledger. */
  readonly scope: string;
  /** True when more than one credential may spend this pool. */
  readonly shared: boolean;
  /** Why the pool is shared or separate; never a key. */
  readonly reason: string;
};

/** One Firecrawl Account; a summary never echoes the API key. */
export type FirecrawlAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly pool: FirecrawlPool;
};

/** The Firecrawl connection state across Accounts. */
export type FirecrawlConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly FirecrawlAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account; the key is the only upstream credential. */
export type FirecrawlConnectRequest = {
  readonly account: AccountName;
  readonly apiKey: string;
};

/** `GET /v2/team/credit-usage` as Firecrawl answers it. */
export type FirecrawlCreditUsage = {
  readonly remainingCredits?: number;
  readonly planCredits?: number;
  readonly billingPeriodStart?: string | null;
  readonly billingPeriodEnd?: string | null;
};

/**
 * One credit measurement. `measured: false` means the answer did not verify
 * the free plan and a live billing period; the numbers are then null, never
 * zero.
 */
export type FirecrawlCreditReport = {
  readonly account: AccountName;
  readonly measured: boolean;
  readonly plan: 'free' | 'unknown';
  readonly limitCredits: number | null;
  readonly usedCredits: number | null;
  readonly remainingCredits: number | null;
  readonly headroomPercent: number | null;
  readonly window: { readonly startsAt: string; readonly endsAt: string } | null;
  readonly reason?: string;
  readonly collectedAt: string;
};

/** One web search request; `limit` defaults to 5. */
export type FirecrawlSearchRequest = {
  readonly account?: AccountName;
  readonly query: string;
  readonly limit?: number;
};

/** One web result, normalized from Firecrawl's answer. */
export type FirecrawlSearchHit = {
  readonly url?: string;
  readonly title?: string;
  readonly description?: string;
};

/** One completed search; the id is Firecrawl's job id. */
export type FirecrawlSearchResult = {
  readonly account: AccountName;
  readonly searchId: string | null;
  readonly creditsUsed: number | null;
  readonly results: readonly FirecrawlSearchHit[];
};

/** The one operation the balanced Firecrawl grant serves. */
export type FirecrawlOperation = 'search-web';

/** What one operation accepts and answers; the gateway validates against it. */
export type FirecrawlOperationContract = {
  readonly operation: FirecrawlOperation;
  readonly request: readonly string[];
  readonly response: readonly string[];
  readonly queryMaxLength: number;
  readonly limit: { readonly min: number; readonly max: number; readonly default: number };
};
