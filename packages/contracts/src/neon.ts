import type { AccountName, InventoryMetadata } from './index';

/**
 * The Neon connection wire shapes.
 *
 * Neon authenticates with one API key per Account. The key can see every
 * project of its organizations, so an optional scope narrows reads to one
 * project or organization instead of pretending the key is project-bound.
 */

/** The project/organization a Neon Account's reads are narrowed to. */
export type NeonScope = {
  readonly projectId?: string;
  readonly organizationId?: string;
};

/** One Neon Account: its scope and whether its key is stored; never the key. */
export type NeonAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: NeonScope;
};

/** The Neon connection state across Accounts. */
export type NeonConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly NeonAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the API key plus an optional read scope. */
export type NeonConnectRequest = {
  readonly account: AccountName;
  readonly neonApiKey: string;
  readonly scope?: NeonScope;
};

/** Neon serves the database Capability only. */
export type NeonService = 'database';

/** One Neon project (or branch) in inventory. */
export type NeonInventoryResource = {
  readonly id: string;
  readonly service: NeonService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one product read ended. */
export type NeonServiceState = {
  readonly service: NeonService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/**
 * The Neon inventory. `partial` means a page after the first failed (or the
 * cursor repeated): the projects read so far are kept and the warning names
 * what is missing.
 */
export type NeonInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly NeonServiceState[];
  readonly resources: readonly NeonInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Cursor pages read; the repeat guard stops a cursor that does not move. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type NeonDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One project's detail: best-effort sections. */
export type NeonResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly NeonDetailSection[];
};

/** What a Neon action may do; query and execute stay configuration-only. */
export type NeonActionName = 'list-branches' | 'query' | 'execute';

/** One action request; a project id falls back to the Account scope. */
export type NeonActionRequest = {
  readonly account?: AccountName;
  readonly action: NeonActionName;
  readonly projectId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type NeonActionResult = {
  readonly action: NeonActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type NeonVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Neon endpoints; fake values only. */
export const NEON_FIXTURE = {
  apiKey: 'napi_fixture_key',
  organizationId: 'org-spring-garden-12345',
  projectId: 'shiny-wind-028834',
  projectName: 'app',
  region: 'aws-us-east-2',
} as const;
