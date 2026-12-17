import type { AccountName, InventoryMetadata } from './index';

/**
 * The Turso connection wire shapes.
 *
 * One platform token sees every organization the Account belongs to, so the
 * optional organization scope narrows reads instead of assuming a token is
 * bound to one organization. A usage read that is forbidden leaves headroom
 * unknown: it is never reported as zero or as a full allowance.
 */

/** The organization/group a Turso Account's reads are narrowed to. */
export type TursoScope = {
  readonly organizationSlug?: string;
  readonly group?: string;
};

/** One Turso Account: its scope and whether its token is stored; never the token. */
export type TursoAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: TursoScope;
};

/** The Turso connection state across Accounts. */
export type TursoConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly TursoAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the platform token plus an optional read scope. */
export type TursoConnectRequest = {
  readonly account: AccountName;
  readonly tursoApiToken: string;
  readonly scope?: TursoScope;
};

/** Turso serves the database Capability only. */
export type TursoService = 'database';

/** One Turso database in inventory. */
export type TursoInventoryResource = {
  readonly id: string;
  readonly service: TursoService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** One organization's read outcome and its database headroom. */
export type TursoOrganizationState = {
  readonly slug: string;
  readonly name: string;
  readonly databases: number;
  /** Remaining database allowance 0-100; null when the usage read was refused. */
  readonly headroomPercent: number | null;
  readonly message?: string;
};

/**
 * The Turso inventory. `partial` means one organization's database list
 * failed while another answered; `headroom` is null when any organization's
 * allowance is unknown, because the most constrained one cannot be named.
 */
export type TursoInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly {
    readonly service: TursoService;
    readonly state: 'ok' | 'partial' | 'unavailable';
    readonly message?: string;
  }[];
  readonly organizations: readonly TursoOrganizationState[];
  readonly resources: readonly TursoInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  readonly headroomPercent: number | null;
};

/** One section of a resource detail. */
export type TursoDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One database's detail: the database and its organization's usage. */
export type TursoResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly TursoDetailSection[];
};

/** What a Turso action may do; query and execute stay configuration-only. */
export type TursoActionName = 'query' | 'execute';

/** One action request; the database is resolved from the id or the scope. */
export type TursoActionRequest = {
  readonly account?: AccountName;
  readonly action: TursoActionName;
  readonly databaseId?: string;
  readonly statement?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type TursoActionResult = {
  readonly action: TursoActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type TursoVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Turso endpoints; fake values only. */
export const TURSO_FIXTURE = {
  apiToken: 'turso_fixture_platform_token',
  organizationSlug: 'fixture-org',
  databaseName: 'app',
} as const;
