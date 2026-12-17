import type { AccountName, InventoryMetadata } from './index';

/**
 * The MongoDB Atlas connection wire shapes.
 *
 * Atlas authenticates with an API key pair over HTTP Digest (the public key
 * is the user, the private key the password). A key pair can see several
 * projects, so an optional project scope narrows reads; a project the key
 * cannot see is a permission rejection, not an empty list.
 */

/** The Atlas project (group) a MongoDB Atlas Account's reads are narrowed to. */
export type AtlasScope = {
  readonly projectId?: string;
};

/** One Atlas Account: its scope and whether its key pair is stored. */
export type AtlasAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly scope: AtlasScope;
};

/** The Atlas connection state across Accounts. */
export type AtlasConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly AtlasAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the API key pair plus an optional project scope. */
export type AtlasConnectRequest = {
  readonly account: AccountName;
  readonly mongodbAtlasPublicKey: string;
  readonly mongodbAtlasPrivateKey: string;
  readonly scope?: AtlasScope;
};

/** Atlas serves the database Capability only. */
export type AtlasService = 'database';

/** One Atlas cluster in inventory. */
export type AtlasInventoryResource = {
  readonly id: string;
  readonly service: AtlasService;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** One project's read outcome: its clusters or why they are missing. */
export type AtlasProjectState = {
  readonly id: string;
  readonly name?: string;
  readonly clusters: number;
  readonly state: 'ok' | 'unavailable';
  readonly message?: string;
};

/**
 * The Atlas inventory. `partial` means one project's cluster list failed
 * while another project answered; the warning names the project.
 */
export type AtlasInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly {
    readonly service: AtlasService;
    readonly state: 'ok' | 'partial' | 'unavailable';
    readonly message?: string;
  }[];
  readonly projects: readonly AtlasProjectState[];
  readonly resources: readonly AtlasInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
  /** Pages read per project list; Atlas pages with pageNum/itemsPerPage. */
  readonly pages: number;
};

/** One section of a resource detail. */
export type AtlasDetailSection = {
  readonly label: string;
  readonly status: 'available' | 'unavailable';
  readonly data?: unknown;
};

/** One cluster's detail: the project and the cluster. */
export type AtlasResourceDetail = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly sections: readonly AtlasDetailSection[];
};

/** What an Atlas action may do; query and execute stay configuration-only. */
export type AtlasActionName = 'query' | 'execute';

/** One action request; the cluster is resolved from the project scope. */
export type AtlasActionRequest = {
  readonly account?: AccountName;
  readonly action: AtlasActionName;
  readonly projectId?: string;
  readonly clusterName?: string;
};

/** One action's answer; an unsupported action explains itself instead of guessing. */
export type AtlasActionResult = {
  readonly action: AtlasActionName;
  readonly supported: boolean;
  readonly reason?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** What a bounded credential check found. */
export type AtlasVerification = {
  readonly state: 'verified' | 'rejected' | 'unavailable';
  readonly message: string;
  readonly checkedAt: string;
};

/** A deterministic stand-in for the Atlas endpoints; fake values only. */
export const ATLAS_FIXTURE = {
  publicKey: 'fixture-public',
  privateKey: 'fixture-private',
  projectId: '5e2211c17a3e5a48f5497de3',
  clusterName: 'Cluster0',
} as const;
