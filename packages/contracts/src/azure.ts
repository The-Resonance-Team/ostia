import type { AccountName, InventoryMetadata } from './index';

/**
 * The Azure connection wire shapes.
 *
 * Azure authenticates a service principal against a tenant and reads one
 * subscription. Both halves are the scope: the tenant issues the token and the
 * subscription bounds every ARM request.
 */

/** The tenant and subscription an Azure Account's reads are bound to. */
export type AzureScope = {
  readonly tenantId: string;
  readonly subscriptionId: string;
};

/** One Azure Account: its scope and whether its principal secret is stored. */
export type AzureAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: AzureScope;
};

/** The Azure connection state across Accounts. */
export type AzureConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly AzureAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the service principal and the tenant/subscription scope. */
export type AzureConnectRequest = {
  readonly account: AccountName;
  readonly azureClientId: string;
  readonly azureClientSecret: string;
  readonly scope?: AzureScope;
};

/** The Azure capability groups the ARM resource list is filtered into. */
export type AzureService = 'compute' | 'ai';

/** One Azure resource in inventory. */
export type AzureInventoryResource = {
  readonly id: string;
  readonly service: AzureService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one service read ended. */
export type AzureServiceState = {
  readonly service: AzureService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/**
 * The Azure inventory. `partial` means a continuation page failed (or a
 * nextLink repeated): the resources read so far are kept and the warning names
 * what is missing.
 */
export type AzureInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly AzureServiceState[];
  readonly resources: readonly AzureInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** ARM pages read. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type AzureDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type AzureResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly AzureDetailSection[];
};

/** What an Azure action may do; every baseline write is configuration-only. */
export type AzureActionName = 'invoke-app' | 'invoke-function' | 'infer';

/** One action request. */
export type AzureActionRequest = {
  readonly account?: AccountName;
  readonly action: AzureActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type AzureActionResult = {
  readonly action: AzureActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type AzureVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Azure endpoints; fake values only. */
export const AZURE_FIXTURE = {
  tenantId: '11111111-1111-1111-1111-111111111111',
  clientId: '33333333-3333-3333-3333-333333333333',
  clientSecret: 'fixture-azure-client-secret',
  subscriptionId: '22222222-2222-2222-2222-222222222222',
} as const;
