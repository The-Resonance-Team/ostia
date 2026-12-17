import type { AccountName, InventoryMetadata } from './index';

/**
 * The Grafana Cloud connection wire shapes.
 *
 * Grafana Cloud authenticates with a Cloud Access Policy token per Account.
 * Every read is scoped to one organization slug: the token may reach several
 * organizations, so the scope is what a request is bound to.
 */

/** The organization a Grafana Cloud Account's reads are scoped to. */
export type GrafanaCloudScope = {
  readonly organization: string;
};

/** One Grafana Cloud Account: its organization and whether its token is stored. */
export type GrafanaCloudAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: GrafanaCloudScope;
};

/** The Grafana Cloud connection state across Accounts. */
export type GrafanaCloudConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly GrafanaCloudAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the token and the organization it is used for. */
export type GrafanaCloudConnectRequest = {
  readonly account: AccountName;
  readonly grafanaCloudApiToken: string;
  readonly scope?: GrafanaCloudScope;
};

/** The Grafana Cloud Capability groups the directory reports. */
export type GrafanaCloudService = 'stacks';

/** How one Grafana Cloud service read ended. */
export type GrafanaCloudServiceState = {
  readonly service: GrafanaCloudService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/** One Grafana Cloud resource in inventory. */
export type GrafanaCloudInventoryResource = {
  readonly id: string;
  readonly service: GrafanaCloudService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** The Grafana Cloud inventory: one organization-scoped stack list. */
export type GrafanaCloudInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly GrafanaCloudServiceState[];
  readonly resources: readonly GrafanaCloudInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Stack pages read. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type GrafanaCloudDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type GrafanaCloudResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly GrafanaCloudDetailSection[];
};

/** What a Grafana Cloud action may do; every baseline write is configuration-only. */
export type GrafanaCloudActionName = 'read-metrics' | 'read-logs' | 'read-traces';

/** One action request. */
export type GrafanaCloudActionRequest = {
  readonly account?: AccountName;
  readonly action: GrafanaCloudActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type GrafanaCloudActionResult = {
  readonly action: GrafanaCloudActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type GrafanaCloudVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Grafana Cloud endpoints; fake values only. */
export const GRAFANA_CLOUD_FIXTURE = {
  apiToken: 'fixture-grafana-cloud-token',
  organization: 'fixture-org',
} as const;
