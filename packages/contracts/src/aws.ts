import type { AccountName, InventoryMetadata } from './index';

/**
 * The AWS connection wire shapes.
 *
 * AWS authenticates with an access key pair per Account (plus an optional
 * session token for temporary credentials). The Account is the credential set
 * itself; the region is the request scope every signed read is bound to.
 */

/** The region an AWS Account's reads are signed for. */
export type AwsScope = {
  readonly region: string;
};

/** One AWS Account: its region and whether its key pair is stored; never the secret. */
export type AwsAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: AwsScope;
};

/** The AWS connection state across Accounts. */
export type AwsConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly AwsAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the access key pair and the region to sign for. */
export type AwsConnectRequest = {
  readonly account: AccountName;
  readonly awsAccessKeyId: string;
  readonly awsSecretAccessKey: string;
  readonly awsSessionToken?: string;
  readonly scope?: AwsScope;
};

/** The AWS capability groups inventory is read by. */
export type AwsService = 'compute' | 'storage' | 'database';

/** One AWS resource in inventory. */
export type AwsInventoryResource = {
  readonly id: string;
  readonly service: AwsService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one service read ended. */
export type AwsServiceState = {
  readonly service: AwsService;
  readonly state: 'ok' | 'partial' | 'unavailable';
  readonly message?: string;
};

/**
 * The AWS inventory. `partial` means at least one resource type failed (or a
 * NextToken repeated): the resources read so far are kept and the warning
 * names what is missing.
 */
export type AwsInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly AwsServiceState[];
  readonly resources: readonly AwsInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Cloud Control pages read across every resource type. */
  readonly pages: number;
};

/** One section of a resource detail; a failed read is unavailable, not empty. */
export type AwsDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One resource's detail: best-effort sections. */
export type AwsResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly AwsDetailSection[];
};

/** What an AWS action may do; every baseline write is configuration-only. */
export type AwsActionName = 'invoke-function' | 'read-object' | 'query-database' | 'read-table';

/** One action request. */
export type AwsActionRequest = {
  readonly account?: AccountName;
  readonly action: AwsActionName;
  readonly resourceId?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type AwsActionResult = {
  readonly action: AwsActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type AwsVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the AWS endpoints; fake values only. */
export const AWS_FIXTURE = {
  accessKeyId: 'fixture-aws-access-key',
  secretAccessKey: 'fixture-aws-secret-key',
  sessionToken: 'fixture-aws-session-token',
  region: 'us-east-1',
} as const;
