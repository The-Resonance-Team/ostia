import type { AccountName } from './index';

/** One Context7 teamspace as the teamspace list answers it. */
export type Context7Teamspace = {
  readonly id: string;
  readonly name?: string;
  readonly role?: string;
  readonly ownerPlan?: string | null;
};

/**
 * One allowance ledger.
 *
 * A Context7 allowance belongs to the verified teamspace, not to a token:
 * two credentials that resolve to the same teamspace share this ledger.
 */
export type Context7Ledger = {
  /** The stable ledger scope; one verified teamspace is one entitlement. */
  readonly scope: string;
  readonly teamspace: string;
  /** The Account labels whose credentials resolve to this ledger. */
  readonly credentials: readonly AccountName[];
};

/** One Context7 Account; the teamspace is public metadata, the key is not. */
export type Context7AccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly teamspace: Context7Teamspace | null;
  /** The ledger scope, or null while the teamspace is unverified. */
  readonly ledger: string | null;
};

/** The Context7 connection state with the ledgers its credentials share. */
export type Context7ConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly Context7AccountSummary[];
  readonly ledgers: readonly Context7Ledger[];
  readonly checkedAt: string;
};

/** Connect one Account; any number of credentials may reach one teamspace. */
export type Context7ConnectRequest = {
  readonly account: AccountName;
  readonly apiKey: string;
};

/** `GET /v2/usage` as Context7 answers it. */
export type Context7Usage = {
  readonly plan?: string;
  readonly usageResetsAt?: string;
  readonly member?: { readonly requests?: number; readonly includedInPlan?: number };
};

/** One usage measurement; `measured: false` keeps the numbers null. */
export type Context7UsageReport = {
  readonly account: AccountName;
  readonly measured: boolean;
  readonly plan: 'free' | 'unknown';
  readonly limit: number | null;
  readonly used: number | null;
  readonly headroomPercent: number | null;
  readonly windowEndsAt: string | null;
  /** The shared ledger scope, or null while the teamspace is unverified. */
  readonly ledger: string | null;
  readonly reason?: string;
  readonly collectedAt: string;
};

/** One documentation search; `limit` slices the ranked snippets. */
export type Context7DocumentationRequest = {
  readonly account?: AccountName;
  readonly query: string;
  readonly limit?: number;
};

/** One documentation snippet, ranked by Context7's own rank when present. */
export type Context7Snippet = {
  readonly title?: string;
  readonly description?: string;
  readonly content?: string;
  readonly url?: string;
};

/** One completed documentation search; `empty` is a real no-match answer. */
export type Context7DocumentationResult = {
  readonly account: AccountName;
  readonly empty: boolean;
  readonly results: readonly Context7Snippet[];
};

/** The one operation the balanced Context7 grant serves. */
export type Context7Operation = 'search-documentation';

/** What one operation accepts and answers; the gateway validates against it. */
export type Context7OperationContract = {
  readonly operation: Context7Operation;
  readonly request: readonly string[];
  readonly response: readonly string[];
  readonly queryMaxLength: number;
  readonly limit: { readonly min: number; readonly max: number; readonly default: number };
};
