import { jsonResult, type FetchLike } from '../http';
import { basicAuth } from './http';

/** The Upstash Developer API root (Basic auth: email as user, API key as password). */
export const UPSTASH_API_BASE = 'https://api.upstash.com/v2';

/** One Redis database as `GET /redis/databases` returns it (non-secret fields only). */
export type UpstashDatabase = {
  readonly database_id: string;
  readonly database_name: string;
  readonly database_type?: string;
  readonly region?: string;
  readonly state?: string;
  /** The payment plan of the database: free, payg, pro or paid. */
  readonly type?: string;
  readonly endpoint?: string;
  readonly primary_region?: string;
  readonly db_memory_threshold?: number;
};

/** The usage counters of one database as `GET /redis/stats/{id}` returns them. */
export type UpstashDatabaseStats = {
  /** Bandwidth used in the current month, in bytes. */
  readonly total_monthly_bandwidth?: number;
  readonly total_monthly_requests?: number;
  /** Storage used now, in bytes. */
  readonly current_storage?: number;
  readonly total_monthly_storage?: number;
};

function authorization(email: string, apiKey: string) {
  return { authorization: basicAuth(email, apiKey) };
}

/** Every Redis database in one Upstash account. */
export async function listUpstashDatabases(
  fetchImpl: FetchLike,
  email: string,
  apiKey: string,
): Promise<readonly UpstashDatabase[]> {
  const response = await fetchImpl(`${UPSTASH_API_BASE}/redis/databases`, {
    headers: authorization(email, apiKey),
  });
  return jsonResult<readonly UpstashDatabase[]>(response, 'Upstash Redis database list');
}

/**
 * One database's usage counters, or undefined when the stats call fails.
 *
 * A failed call is not a zero: the caller must treat undefined as unmeasured.
 * https://upstash.com/docs/devops/developer-api/redis/get_database_stats
 */
export async function upstashDatabaseStats(
  fetchImpl: FetchLike,
  email: string,
  apiKey: string,
  databaseId: string,
): Promise<UpstashDatabaseStats | undefined> {
  const response = await fetchImpl(
    `${UPSTASH_API_BASE}/redis/stats/${encodeURIComponent(databaseId)}`,
    { headers: authorization(email, apiKey) },
  );
  if (!response.ok) return undefined;
  return ((await response.json().catch(() => undefined)) ?? undefined) as
    | UpstashDatabaseStats
    | undefined;
}
