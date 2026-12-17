import type { AccountName, InventoryMetadata } from './index';

/**
 * The Google Cloud connection wire shapes.
 *
 * Google Cloud authenticates with a service account key per Account. The key
 * can see every project the service account is granted, so the scope decides
 * whether reads ask a project or the whole organization; exactly one of the
 * two is required.
 */

/** The project or organization a Google Cloud Account's reads are narrowed to. */
export type GoogleCloudScope = {
  readonly projectId?: string;
  readonly organizationId?: string;
};

/** One Google Cloud Account: its scope and whether its key is stored; never the key. */
export type GoogleCloudAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: GoogleCloudScope;
};

/** The Google Cloud connection state across Accounts. */
export type GoogleCloudConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly GoogleCloudAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the service account JSON plus the read scope. */
export type GoogleCloudConnectRequest = {
  readonly account: AccountName;
  readonly googleCloudServiceAccountKey: string;
  readonly scope?: GoogleCloudScope;
};

/** The capability groups Cloud Asset Inventory is read by. */
export type GoogleCloudService = 'compute' | 'storage' | 'database' | 'queue' | 'ai' | 'monitoring';

/** One Google Cloud asset in inventory. */
export type GoogleCloudInventoryResource = {
  readonly id: string;
  readonly service: GoogleCloudService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one service read ended. */
export type GoogleCloudServiceState = {
  readonly service: GoogleCloudService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/**
 * The Google Cloud inventory. `partial` means a page after the first failed
 * (or a pageToken repeated): the assets read so far are kept and the warning
 * names what is missing.
 */
export type GoogleCloudInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly GoogleCloudServiceState[];
  readonly resources: readonly GoogleCloudInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Asset Inventory pages read across every service. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type GoogleCloudDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One asset's detail: best-effort sections. */
export type GoogleCloudResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly GoogleCloudDetailSection[];
};

/** What a Google Cloud action may do; every baseline write is configuration-only. */
export type GoogleCloudActionName =
  'invoke-service' | 'run-job' | 'invoke-function' | 'publish-message';

/** One action request. */
export type GoogleCloudActionRequest = {
  readonly account?: AccountName;
  readonly action: GoogleCloudActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type GoogleCloudActionResult = {
  readonly action: GoogleCloudActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type GoogleCloudVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Google Cloud endpoints; fake values only. */
export const GOOGLE_CLOUD_FIXTURE = {
  clientEmail: 'fixture@example.test',
  projectId: 'fixture-project',
  organizationId: '123456789012',
} as const;
