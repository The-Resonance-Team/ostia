import type { AccountName, InventoryMetadata } from './index';

/**
 * The Vercel connection wire shapes.
 *
 * Vercel authenticates with one access token per Account. The token's user or
 * team is the identity; the optional scope narrows reads to a team and a
 * project, which the API accepts as query parameters on the same token.
 */

/** The team and project a Vercel Account's reads are narrowed to. */
export type VercelScope = {
  readonly teamId?: string;
  readonly projectId?: string;
};

/** One Vercel Account: its scope and whether its token is stored; never the token. */
export type VercelAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: VercelScope;
};

/** The Vercel connection state across Accounts. */
export type VercelConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly VercelAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the access token and the optional scope. */
export type VercelConnectRequest = {
  readonly account: AccountName;
  readonly vercelToken: string;
  readonly scope?: VercelScope;
};

/** The Vercel Capability groups the directory reports. */
export type VercelService = 'deployments' | 'notifications' | 'observability';

/**
 * How one Vercel service stands: a read that ran, or a configuration-only
 * service the baseline never had an adapter for.
 */
export type VercelServiceState = {
  readonly service: VercelService;
  readonly state: 'ok' | 'partial' | 'unavailable' | 'config-only';
  readonly message?: string;
};

/** One Vercel resource in inventory. */
export type VercelInventoryResource = {
  readonly id: string;
  readonly service: VercelService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/**
 * The Vercel inventory. `partial` means a later deployment page failed or a
 * cursor repeated: the resources read so far are kept and the warning names
 * what is missing.
 */
export type VercelInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly VercelServiceState[];
  readonly resources: readonly VercelInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Deployment pages read. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type VercelDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type VercelResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly VercelDetailSection[];
};

/** What a Vercel action may do; every baseline write is configuration-only. */
export type VercelActionName =
  'trigger-approved-deployment' | 'read-notification-configuration' | 'read-observations';

/** One action request. */
export type VercelActionRequest = {
  readonly account?: AccountName;
  readonly action: VercelActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type VercelActionResult = {
  readonly action: VercelActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type VercelVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Vercel endpoints; fake values only. */
export const VERCEL_FIXTURE = {
  token: 'fixture-vercel-token',
  teamId: 'team_fixture',
  projectId: 'prj_fixture',
} as const;
