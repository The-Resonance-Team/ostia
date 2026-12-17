import type { AccountName, InventoryMetadata } from './index';

/**
 * The Sentry connection wire shapes.
 *
 * Sentry authenticates with one auth token per Account. The token sees every
 * organization it was granted; the optional scope narrows reads to one
 * organization slug.
 */

/** The organization a Sentry Account's reads are narrowed to. */
export type SentryScope = {
  readonly organization?: string;
};

/** One Sentry Account: its scope and whether its token is stored; never the token. */
export type SentryAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: SentryScope;
};

/** The Sentry connection state across Accounts. */
export type SentryConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly SentryAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the auth token and the optional organization scope. */
export type SentryConnectRequest = {
  readonly account: AccountName;
  readonly sentryAuthToken: string;
  readonly scope?: SentryScope;
};

/** The Sentry Capability groups the directory reports. */
export type SentryService = 'projects';

/** How one Sentry service read ended. */
export type SentryServiceState = {
  readonly service: SentryService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/** One Sentry resource in inventory. */
export type SentryInventoryResource = {
  readonly id: string;
  readonly service: SentryService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/**
 * The Sentry inventory. `partial` means one organization's project pages
 * failed: the other organizations are kept and the warning names the gap.
 */
export type SentryInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly SentryServiceState[];
  readonly resources: readonly SentryInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Organization and project pages read. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type SentryDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type SentryResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly SentryDetailSection[];
};

/** What a Sentry action may do; every baseline write is configuration-only. */
export type SentryActionName = 'read-issues' | 'read-events' | 'ingest-event';

/** One action request. */
export type SentryActionRequest = {
  readonly account?: AccountName;
  readonly action: SentryActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type SentryActionResult = {
  readonly action: SentryActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type SentryVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Sentry endpoints; fake values only. */
export const SENTRY_FIXTURE = {
  authToken: 'fixture-sentry-auth-token',
  organization: 'fixture-org',
} as const;
