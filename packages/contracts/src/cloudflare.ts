import type { AccountName, Capability } from './index';

/**
 * The Cloudflare connection wire shapes.
 *
 * These mirror Hub's Control Center contracts for the connection surface:
 * stored tokens are always summarized, never echoed. A Cloudflare Account ID
 * is a 32-character hex string and is the stable identity across renames.
 */

/** One Cloudflare account as its API names it. */
export type CloudflareAccountRef = {
  readonly id: string;
  readonly name: string;
};

/** One stored Cloudflare User API token, summarized - never the token value. */
export type CloudflareTokenStatus = {
  readonly id: string;
  readonly accountCount: number;
  /** Every Cloudflare Account ID this token can see. */
  readonly accountIds?: readonly string[];
  /** The operator's primary account for this token (ADR 0017). */
  readonly primaryAccountId?: string;
  /** The last refresh could not reach Cloudflare; the previous result is kept. */
  readonly discoveryFailed: boolean;
};

/** One Control center Account label bound to a Cloudflare Account ID. */
export type CloudflareBoundAccount = {
  readonly id: string;
  readonly account: AccountName;
  readonly name?: string;
};

/** The Cloudflare connection state: token summaries and their account bindings. */
export type CloudflareConnectionStatus = {
  configured: boolean;
  accountCount: number;
  tokens: readonly CloudflareTokenStatus[];
  accounts?: readonly CloudflareBoundAccount[];
  canImportSavedToken?: boolean;
  importFailures?: number;
  /** Control center Account labels mapped from the most recent discovery request. */
  syncedAccounts?: readonly AccountName[];
};

/**
 * What one token/account permission inspection concluded.
 *
 * `unauthorized` is an explicit 401/403 answer; `ambiguous` is everything the
 * provider did not answer clearly (rate limit, timeout, malformed body,
 * upstream fault) and must never be read as a permission rejection.
 */
export const CLOUDFLARE_ACCESS_STATES = [
  'verified',
  'partial',
  'unauthorized',
  'ambiguous',
  'unreachable',
] as const;

export type CloudflareAccessState = (typeof CLOUDFLARE_ACCESS_STATES)[number];

/** One token's permission evidence for one Cloudflare account. */
export type CloudflareAccessCheck = {
  readonly accountId: string;
  readonly state: CloudflareAccessState;
  readonly message: string;
  readonly checkedAt: string;
  /** Permission groups the token policies grant on this account, when inspected. */
  readonly permissionGroups?: number;
};

/** One Cloudflare service read probe result. */
export const CLOUDFLARE_SERVICE_READ_STATES = [
  'verified',
  'partial',
  'unauthorized',
  'ambiguous',
  'unsupported',
] as const;

export type CloudflareServiceReadState = (typeof CLOUDFLARE_SERVICE_READ_STATES)[number];

/** Evidence that one Cloudflare service read was accepted, rejected or unresolved. */
export type CloudflareServiceReadCheck = {
  readonly account: AccountName;
  readonly accountId?: string;
  readonly capability: Capability;
  readonly state: CloudflareServiceReadState;
  readonly message: string;
  readonly checkedAt: string;
};

/** The connect/refresh request body (`PUT /settings/cloudflare-connection`). */
export type CloudflareConnectRequest = {
  readonly token?: string;
  readonly importSavedToken?: boolean;
};

/** The primary-account request body (`PATCH /settings/cloudflare-connection`). */
export type CloudflarePrimaryRequest = {
  readonly tokenId: string;
  readonly accountId: string;
};

/** The Cloudflare connection answer with its latest checks and refresh error. */
export type CloudflareConnectionReport = CloudflareConnectionStatus & {
  readonly access?: readonly CloudflareAccessCheck[];
  readonly services?: readonly CloudflareServiceReadCheck[];
  readonly refreshError?: string;
  readonly checkedAt?: string;
};
