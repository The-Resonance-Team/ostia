import type { AccountName, Capability, InventoryMetadata, OracleScopeDiscovery } from './index';

/**
 * The Oracle Cloud connection wire shapes.
 *
 * Oracle Cloud keeps two identities apart (ADR 0018): the signing principal -
 * the tenancy/user/fingerprint whose API key signs a request - and the
 * resource tenancy whose compartments and resources are read. An Account
 * supplies defaults for both, and each Service connection can override the
 * signing principal, region or compartment it uses. Private keys and OCIDs
 * are secret material: no response ever echoes a private key.
 */

/** The non-secret summary of one signing principal. */
export type OracleSigningPrincipalSummary = {
  readonly tenancy: string;
  readonly user: string;
  readonly fingerprint: string;
  readonly region: string;
};

/** The non-secret summary of one resource scope. */
export type OracleResourceScopeSummary = {
  /** The tenancy that owns the resources. */
  readonly tenancy: string;
  /** The compartment read; equal to the tenancy when the root is selected. */
  readonly compartment: string;
  /** True only when the compartment is the resource tenancy root. */
  readonly root: boolean;
};

/** One Service connection's effective signing principal and scope. */
export type OracleServiceScopeSummary = {
  readonly capability: Capability;
  readonly signing: OracleSigningPrincipalSummary;
  readonly scope: OracleResourceScopeSummary;
  /** True when the signing principal's tenancy differs from the resource tenancy. */
  readonly delegated: boolean;
  /** True when this Service connection overrides an Account default. */
  readonly overridden: boolean;
};

/** One Oracle Cloud Account as the connection surface reports it. */
export type OracleCloudAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly signing: OracleSigningPrincipalSummary;
  readonly scope: OracleResourceScopeSummary;
  readonly services: readonly OracleServiceScopeSummary[];
};

/** The Oracle Cloud connection state; never a private key. */
export type OracleCloudConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly OracleCloudAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the signing key plus the default resource scope. */
export type OracleCloudConnectRequest = {
  readonly account: AccountName;
  readonly oracleOcid: string;
  readonly oracleUserOcid: string;
  readonly oracleFingerprint: string;
  readonly oraclePrivateKey: string;
  readonly oracleRegion: string;
  /** Default compartment; empty or the tenancy selects the root explicitly. */
  readonly oracleCompartmentId?: string;
  /** The resource tenancy; defaults to the signing tenancy. */
  readonly resourceTenancy?: string;
};

/** Override one Service connection's signing principal or scope. */
export type OracleServiceConnectionRequest = {
  readonly account: AccountName;
  readonly capability: Capability;
  readonly oracleUserOcid?: string;
  readonly oracleFingerprint?: string;
  readonly oraclePrivateKey?: string;
  readonly oracleRegion?: string;
  readonly oracleCompartmentId?: string;
  readonly resourceTenancy?: string;
};

/** What one Service connection override resolved to. */
export type OracleServiceConnectionReport = OracleServiceScopeSummary & {
  readonly account: AccountName;
};

/**
 * Why one OCI call failed.
 *
 * `unauthorized` and `forbidden` are explicit permission rejections: OCI
 * answered 401/403. `rate-limited`, `timeout`, `malformed`, `upstream` and
 * `network` are ambiguous: OCI did not say the principal lacks permission,
 * so they must never be reported as a rejection.
 */
export const ORACLE_CLOUD_FAILURE_KINDS = [
  'unauthorized',
  'forbidden',
  'rate-limited',
  'timeout',
  'malformed',
  'upstream',
  'network',
] as const;

export type OracleCloudFailureKind = (typeof ORACLE_CLOUD_FAILURE_KINDS)[number];

/** One failed OCI read, kept beside the resources that did load. */
export type OracleCloudFailure = {
  readonly service: string;
  readonly kind: OracleCloudFailureKind;
  readonly status?: number;
  readonly message: string;
};

/** The query for one inventory page. */
export type OracleCloudInventoryQuery = {
  readonly account?: AccountName;
  readonly capability?: Capability;
  readonly region?: string;
  readonly compartment?: string;
  /** Opaque cursor from a previous page. */
  readonly page?: string;
};

/** One OCI resource as inventory returns it. */
export type OracleCloudInventoryResource = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  /** The OCI service that owns it, e.g. `compute` or `object-storage`. */
  readonly service: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/**
 * One inventory page: the resources that loaded plus the failures that did
 * not. `partial` is true when at least one read failed but another returned
 * data (or an empty success); a report with no successful read is still
 * partial because it carries the failures.
 */
export type OracleCloudInventoryReport = {
  readonly account: AccountName;
  readonly region: string;
  readonly compartment: string;
  readonly rootCompartment: boolean;
  readonly partial: boolean;
  readonly resources: readonly OracleCloudInventoryResource[];
  readonly warnings: readonly string[];
  readonly failures: readonly OracleCloudFailure[];
  readonly next?: string;
};

/** One block or boot volume backup OCI holds. */
export type OracleCloudBackup = {
  readonly id: string;
  readonly kind: 'volume-backup' | 'boot-volume-backup';
  readonly name: string;
  readonly lifecycleState?: string;
  readonly sizeInGBs?: number;
  readonly timeCreated?: string;
};

/** The backup inventory; a failed backup list is a warning, not a lost list. */
export type OracleCloudBackupReport = {
  readonly account: AccountName;
  readonly partial: boolean;
  readonly backups: readonly OracleCloudBackup[];
  readonly warnings: readonly string[];
  readonly failures: readonly OracleCloudFailure[];
};

/** Restore one backup into a new block volume. */
export type OracleCloudRestoreRequest = {
  readonly account?: AccountName;
  readonly backupId: string;
  readonly backupKind: 'volume-backup' | 'boot-volume-backup';
  readonly availabilityDomain: string;
  readonly displayName?: string;
  readonly compartment?: string;
};

/** The volume a restore created. */
export type OracleCloudRestoreResult = {
  readonly kind: 'volume' | 'boot-volume';
  readonly name: string;
  readonly volumeId: string;
  readonly sourceBackupId: string;
};

/** One ONS topic as discovery returns it. */
export type OracleCloudTopicSummary = {
  readonly id: string;
  readonly name: string;
};

/** Topic discovery: the topics found and what could not be listed. */
export type OracleCloudTopicDiscovery = {
  readonly topics: readonly OracleCloudTopicSummary[];
  readonly warnings: readonly string[];
};

/** Publish one message to an ONS topic. */
export type OracleCloudPublishRequest = {
  readonly account?: AccountName;
  readonly topicId: string;
  readonly message: string;
  readonly title?: string;
};

/** The ONS message id proves the publish. */
export type OracleCloudPublishResult = {
  readonly delivery: string;
  readonly topicId: string;
};

/** Region and compartment discovery keeps the shared scope shape. */
export type OracleCloudScopeDiscovery = OracleScopeDiscovery;
