import type { AccountName, InventoryMetadata } from './index';

/**
 * The Upstash connection wire shapes.
 *
 * Upstash has two credential planes that must never be conflated:
 *
 * - the **management** credentials (account email + Developer API key) read
 *   databases, QStash users and Vector indexes through the Developer API;
 * - the **data** credentials (a database REST URL + REST token) run Redis
 *   commands against one database.
 *
 * The Developer API uses HTTP Basic auth over email:key; the Redis REST data
 * plane uses a Bearer token. A response summarizes both: it never echoes the
 * API key or the REST token.
 */

/** The management credential state of one Account; never the key. */
export type UpstashManagementStatus = {
  readonly configured: boolean;
  /** The account email; it is the Basic-auth user, not a secret. */
  readonly email?: string;
};

/** The data credential state of one Account; never the token. */
export type UpstashDataStatus = {
  readonly configured: boolean;
  /** The database REST host the token is sent to. */
  readonly endpoint?: string;
};

/** The database or region an Account's reads are narrowed to. */
export type UpstashScope = {
  readonly databaseId?: string;
  readonly region?: string;
};

/** One Upstash Account: both credential planes and its scope. */
export type UpstashAccountSummary = {
  readonly account: AccountName;
  readonly management: UpstashManagementStatus;
  readonly data: UpstashDataStatus;
  readonly scope: UpstashScope;
};

/** The Upstash connection state. */
export type UpstashConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly UpstashAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: management credentials plus an optional data plane. */
export type UpstashConnectRequest = {
  readonly account: AccountName;
  readonly upstashEmail: string;
  readonly upstashApiKey: string;
  readonly redisUrl?: string;
  readonly redisToken?: string;
  readonly scope?: UpstashScope;
};

/** Set or replace only the data-plane credentials of an Account. */
export type UpstashDataCredentialRequest = {
  readonly account: AccountName;
  readonly redisUrl: string;
  readonly redisToken: string;
  readonly scope?: UpstashScope;
};

/** The three products the Developer API exposes. */
export const UPSTASH_SERVICES = ['redis', 'qstash', 'vector'] as const;

export type UpstashService = (typeof UPSTASH_SERVICES)[number];

/** One Upstash resource; `service` names which product returned it. */
export type UpstashInventoryResource = {
  readonly id: string;
  readonly service: UpstashService;
  readonly kind: string;
  readonly name?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** How one product's read ended. */
export type UpstashServiceState = {
  readonly service: UpstashService;
  readonly state: 'ok' | 'unavailable';
  readonly message?: string;
};

/** The Upstash inventory: each product read independently. */
export type UpstashInventoryReport = {
  readonly account: AccountName;
  readonly services: readonly UpstashServiceState[];
  readonly resources: readonly UpstashInventoryResource[];
  readonly partial: boolean;
  readonly warnings: readonly string[];
};

/** One database's monthly bandwidth counter. */
export type UpstashBandwidthMetric = {
  readonly databaseId: string;
  readonly databaseName: string;
  readonly usedBytes: number;
  /** The free allowance for this database. */
  readonly limitBytes: number;
  /** Remaining fraction 0-100, or null when unmeasured. */
  readonly headroomPercent: number | null;
  /** True when the plan is not the free plan, so no free allowance applies. */
  readonly paid: boolean;
};

/**
 * The bandwidth report. `measured` is false when any counter could not be
 * read: an unreadable counter is never reported as zero, and the whole answer
 * stays unverified rather than summing a partial set.
 */
export type UpstashBandwidthReport = {
  readonly configured: boolean;
  readonly measured: boolean;
  readonly usedBytes: number | null;
  readonly limitBytes: number | null;
  readonly headroomPercent: number | null;
  readonly databases: readonly UpstashBandwidthMetric[];
  readonly window: { readonly startsAt: string; readonly endsAt: string };
  /** Why the report is unmeasured, when it is. */
  readonly reason?: string;
  readonly collectedAt: string;
};

/** One Redis command on a database's REST endpoint. */
export type UpstashRedisActionRequest = {
  readonly account?: AccountName;
  /** Defaults to the Account's stored REST host; another host is refused. */
  readonly endpoint?: string;
  readonly action: 'get' | 'set' | 'delete';
  readonly key: string;
  readonly value?: string;
};

/** What one Redis command returned. */
export type UpstashRedisActionResult = {
  readonly endpoint: string;
  readonly key: string;
  readonly action: 'get' | 'set' | 'delete';
  readonly result: string | number | null;
  readonly delivery: string;
};
