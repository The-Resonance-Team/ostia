import type { AccountName, InventoryMetadata } from './index';

/**
 * The GitHub connection wire shapes.
 *
 * GitHub authenticates with one token per Account. The token belongs to a
 * user; the optional scope narrows reads to an organization and a repository
 * without changing the identity the token proves.
 */

/** The organization and repository a GitHub Account's reads are narrowed to. */
export type GithubScope = {
  readonly organization?: string;
  readonly repository?: string;
};

/** One GitHub Account: its scope and whether its token is stored; never the token. */
export type GithubAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: GithubScope;
};

/** The GitHub connection state across Accounts. */
export type GithubConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly GithubAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the token and the optional scope. */
export type GithubConnectRequest = {
  readonly account: AccountName;
  readonly githubToken: string;
  readonly scope?: GithubScope;
};

/** The GitHub Capability groups the directory reports. */
export type GithubService = 'actions';

/** How one GitHub service read ended. */
export type GithubServiceState = {
  readonly service: GithubService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/** One GitHub resource in inventory. */
export type GithubInventoryResource = {
  readonly id: string;
  readonly service: GithubService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/**
 * The GitHub inventory. `partial` means one repository's workflow list failed:
 * the other repositories are kept and the warning names the gap.
 */
export type GithubInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly GithubServiceState[];
  readonly resources: readonly GithubInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Repository pages and workflow pages read. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type GithubDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type GithubResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly GithubDetailSection[];
};

/** What a GitHub action may do; the baseline serves verification and inventory only. */
export type GithubActionName = 'read-run' | 'dispatch-approved-workflow';

/** One action request. */
export type GithubActionRequest = {
  readonly account?: AccountName;
  readonly action: GithubActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type GithubActionResult = {
  readonly action: GithubActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type GithubVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the GitHub endpoints; fake values only. */
export const GITHUB_FIXTURE = {
  token: 'fixture-github-token',
  organization: 'octo-org',
  repository: 'octo-org/control',
} as const;
