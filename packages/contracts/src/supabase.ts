import type { AccountName, InventoryMetadata } from './index';

/**
 * The Supabase connection wire shapes.
 *
 * Supabase has two credential planes: the Management API access token
 * (account-wide) and the optional storage service key (one project's data
 * plane). The project reference is a scope, not a secret: every management
 * read of the project surfaces needs it.
 */

/** The project (and optional organization) a Supabase Account acts on. */
export type SupabaseScope = {
  readonly projectRef: string;
  readonly organizationSlug?: string;
};

/** One Supabase Account: its scope and which credential planes are stored. */
export type SupabaseAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: SupabaseScope;
  readonly storage: { readonly configured: boolean };
};

/** The Supabase connection state across Accounts. */
export type SupabaseConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly SupabaseAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the access token, the project scope and an optional storage key. */
export type SupabaseConnectRequest = {
  readonly account: AccountName;
  readonly supabaseAccessToken: string;
  /** Required on a first connect; a reconnect keeps the stored project when omitted. */
  readonly supabaseProjectRef?: string;
  readonly supabaseStorageServiceKey?: string;
  readonly scope?: Omit<SupabaseScope, 'projectRef'>;
};

/** The three Capabilities Supabase serves. */
export type SupabaseService = 'database' | 'storage' | 'compute';

/** One Supabase resource; `service` names which surface returned it. */
export type SupabaseInventoryResource = {
  readonly id: string;
  readonly service: SupabaseService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one surface's read ended. */
export type SupabaseServiceState = {
  readonly service: SupabaseService;
  readonly state: 'ok' | 'unavailable';
  readonly message?: string;
};

/** The Supabase inventory: the project list and the scoped project's surfaces. */
export type SupabaseInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly SupabaseServiceState[];
  readonly resources: readonly SupabaseInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
};

/** One section of a resource detail. */
export type SupabaseDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One project's detail: project, buckets and edge functions. */
export type SupabaseResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly SupabaseDetailSection[];
};

/**
 * What a Supabase action may do. Bucket provisioning is a baseline handler;
 * object reads and function invocation stay configuration-only.
 */
export type SupabaseActionName =
  | 'create-bucket'
  | 'delete-bucket'
  | 'read-object'
  | 'write-object'
  | 'delete-object'
  | 'invoke-function';

/** One action request; the bucket is the resource the action owns. */
export type SupabaseActionRequest = {
  readonly account?: AccountName;
  readonly action: SupabaseActionName;
  readonly bucket?: string;
  readonly objectPath?: string;
  readonly functionSlug?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type SupabaseActionResult = {
  readonly action: SupabaseActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type SupabaseVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Supabase endpoints; fake values only. */
export const SUPABASE_FIXTURE = {
  accessToken: 'sbp_fixture_access_token',
  storageServiceKey: 'sbp_fixture_storage_service_key',
  projectRef: 'abcdefghijklmnopqrst',
  organizationSlug: 'fixture-org',
} as const;
