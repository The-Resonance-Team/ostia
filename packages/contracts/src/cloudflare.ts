import type { AccountName, Capability, R2Jurisdiction, R2KeyPermission } from './index';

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

/** One Cloudflare product surface the products module serves. */
export const CLOUDFLARE_PRODUCT_IDS = [
  'r2',
  'd1',
  'kv',
  'queues',
  'workers',
  'workers-ai',
  'vectorize',
  'dns',
] as const;
export type CloudflareProductId = (typeof CLOUDFLARE_PRODUCT_IDS)[number];

/**
 * How one product's list endpoint pages upstream. Each value is proved by the
 * product's own endpoint, never assumed: R2 returns a cursor; D1, Queues,
 * Workers AI and DNS return page/total_pages; KV returns page/total_count;
 * Workers scripts and Vectorize indexes are one collection.
 */
export const CLOUDFLARE_PAGING_STYLES = [
  'cursor',
  'page-total-pages',
  'page-total-count',
  'single',
] as const;
export type CloudflarePagingStyle = (typeof CLOUDFLARE_PAGING_STYLES)[number];

/** Whether one product answered for this account, failed, or is catalog-disabled. */
export type CloudflareProductState = 'ok' | 'failed' | 'disabled';

/** One Flow path's catalog state: enabled, disabled with a reason, or retired. */
export type CloudflareProductPathState = {
  readonly status: 'enabled' | 'disabled' | 'retired';
  readonly reason?: string;
};

/** One product as the catalog exposes it: what it reads, pages and acts on. */
export type CloudflareProductSummary = {
  readonly id: CloudflareProductId;
  readonly label: string;
  readonly capability: Capability;
  readonly kinds: readonly string[];
  readonly paging: CloudflarePagingStyle;
  readonly actions: readonly string[];
  readonly paths?: Readonly<Record<string, CloudflareProductPathState>>;
};

/** `GET /cloudflare/products`: the product catalog and its path states. */
export type CloudflareProductCatalog = {
  readonly configured: boolean;
  readonly accountCount: number;
  readonly products: readonly CloudflareProductSummary[];
  readonly r2?: {
    readonly paths: Readonly<Record<'existing-bucket' | 'new-bucket', CloudflareProductPathState>>;
  };
};

export type CloudflareInventoryMetadata = string | number | boolean | readonly string[];

/** One resource a product's inventory returned. */
export type CloudflareInventoryResource = {
  readonly id: string;
  readonly product: CloudflareProductId;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, CloudflareInventoryMetadata>>;
};

/**
 * One product's inventory page. A failed product carries its error and no
 * resources; the other products in the same answer keep theirs.
 */
export type CloudflareProductInventory = {
  readonly product: CloudflareProductId;
  readonly state: CloudflareProductState;
  readonly resources: readonly CloudflareInventoryResource[];
  /** Opaque continuation for this product; absent on the last page. */
  readonly next?: string;
  readonly error?: string;
  readonly disabledReason?: string;
};

/** `GET /cloudflare/products/inventory`: every product, partial when one fails. */
export type CloudflareInventoryResponse = {
  readonly account: AccountName;
  readonly accountId: string;
  readonly products: readonly CloudflareProductInventory[];
  /** True when at least one product failed or is disabled while others answered. */
  readonly partial: boolean;
};

/** The scope of one inventory read. */
export type CloudflareInventoryQuery = {
  readonly account?: AccountName;
  readonly jurisdiction?: R2Jurisdiction;
};

/** The scope of one product page read. */
export type CloudflareProductPageQuery = CloudflareInventoryQuery & {
  readonly cursor?: string;
};

/** One detail section: available with data, or unavailable with no data. */
export type CloudflareResourceSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** `GET /cloudflare/products/{product}/resources/{id}`: best-effort sections. */
export type CloudflareResourceDetail = {
  readonly product: CloudflareProductId;
  readonly id: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly CloudflareResourceSection[];
};

/** `POST /cloudflare/products/{product}/actions`: one product-owned action. */
export type CloudflareActionRequest = {
  readonly action: string;
  readonly resourceId?: string;
  readonly input?: Readonly<Record<string, unknown>>;
};

export type CloudflareActionResult = {
  readonly product: CloudflareProductId;
  readonly action: string;
  readonly detail?: unknown;
};

/**
 * R2 policy lookup: the bucket is readable in the jurisdiction, which
 * permission groups the token can grant, and the policy resource the issued
 * key is scoped to.
 */
export type R2BucketPolicy = {
  readonly account: AccountName;
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly endpoint: string;
  readonly bucketReadable: boolean;
  readonly policyResource: string;
  readonly permissionGroups: readonly {
    readonly permission: R2KeyPermission;
    readonly name: string;
    readonly groupId?: string;
    readonly state: 'available' | 'unavailable';
  }[];
};

/** `POST /cloudflare/products/r2/keys`: issue one key for an existing bucket. */
export type R2AccessKeyRequest = {
  readonly account?: AccountName;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly label: string;
  readonly expiresAt: string;
};

/** How a provider-side revoke ended; absent means revoked and confirmed. */
export type R2AccessKeyRevocation = 'pending-provider' | 'failed-provider';

/**
 * One R2 grant's lifecycle state, derived from its record.
 *
 * `active` is in force; `retiring` was rotated and is still valid until its
 * revoke is confirmed; `revoke-pending` has an unconfirmed provider revoke to
 * retry; `revoked` is gone upstream.
 */
export const R2_GRANT_STATES = ['active', 'retiring', 'revoke-pending', 'revoked'] as const;
export type R2GrantState = (typeof R2_GRANT_STATES)[number];

/** What one R2 grant authorizes: one account, bucket, jurisdiction and permission. */
export type R2GrantScope = {
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
};

/** R2 grants are native Cloudflare tokens, not Control-issued gateway keys. */
export type R2GrantIssuer = 'cloudflare';

/** The operator or process that issued a grant. */
export type R2GrantIssuedBy = {
  readonly kind: string;
  readonly id: string;
};

/**
 * One R2 grant as the API records it; never the secret.
 *
 * The record carries the grant's scope, issuer, key version and handoff time so
 * an operator can audit it. `handoffAt` is the only trace of the one-time
 * secret handoff: the secret itself is never stored or readable again.
 */
export type R2AccessKeySummary = {
  readonly id: string;
  readonly label: string;
  readonly account: AccountName;
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly revokedAt: string | null;
  readonly accessKeyId: string;
  readonly endpoint: string;
  readonly region: 'auto';
  readonly issuer: R2GrantIssuer;
  readonly scope: R2GrantScope;
  readonly keyVersion: number;
  readonly state: R2GrantState;
  readonly issuedBy?: R2GrantIssuedBy;
  readonly handoffAt?: string;
  readonly rotatedFrom?: string;
  readonly supersededBy?: string;
  readonly revokeRequestedAt?: string;
  readonly revokeConfirmedAt?: string;
  readonly revocation?: R2AccessKeyRevocation;
};

/** `POST /cloudflare/products/r2/keys/{id}/rotate`: a new key for the same scope. */
export type R2KeyRotationRequest = {
  /** The new expiry; the current one when omitted. Must be in the future. */
  readonly expiresAt?: string;
};

/** The one-time answer of an issue: the summary plus the secret. */
export type R2AccessKeyIssued = {
  readonly key: R2AccessKeySummary;
  readonly credentials: {
    readonly type: 'r2';
    readonly accountId: string;
    readonly bucket: string;
    readonly endpoint: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
    readonly region: 'auto';
  };
};

/**
 * The states of a new-bucket provisioning Run.
 *
 * `running` and `compensating` are in flight; `completed` committed;
 * `compensated` rolled every provider effect back; `unresolved` means the
 * provider did not confirm cleanup and an operator must reconcile;
 * `failed` failed before any provider write.
 */
export const R2_BUCKET_RUN_STATUSES = [
  'running',
  'completed',
  'compensating',
  'compensated',
  'unresolved',
  'failed',
] as const;
export type R2BucketRunStatus = (typeof R2_BUCKET_RUN_STATUSES)[number];

export type R2BucketRunStep = {
  readonly stage: string;
  readonly outcome: string;
  readonly at: string;
};

/** One new-bucket + key Run with its write-ahead steps and ownership evidence. */
export type R2BucketRun = {
  readonly id: string;
  readonly status: R2BucketRunStatus;
  readonly account: AccountName;
  readonly accountId: string;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly label: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly steps: readonly R2BucketRunStep[];
  readonly bucketCreated: boolean;
  readonly keyId?: string;
  readonly error?: string;
};

/** `POST /cloudflare/products/r2/bucket-runs`: provision a bucket and key. */
export type R2BucketRunLaunch = {
  readonly run: R2BucketRun;
  readonly credentials?: R2AccessKeyIssued['credentials'];
};

export type R2BucketRunRequest = {
  readonly account?: AccountName;
  readonly bucket: string;
  readonly jurisdiction: R2Jurisdiction;
  readonly permission: R2KeyPermission;
  readonly label: string;
  readonly expiresAt: string;
};
