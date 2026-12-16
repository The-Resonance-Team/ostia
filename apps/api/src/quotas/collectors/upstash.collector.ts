import {
  listUpstashDatabases,
  upstashDatabaseStats,
  type UpstashDatabaseStats,
} from '../../capabilities/cache/upstash-client';
import type { CollectedAllowance, ProviderCollector } from './allowance';
import { ALLOWANCE_STALE_AFTER_MS } from './allowance';

/**
 * The free Redis plan allows 10 GB of bandwidth per month.
 * https://upstash.com/pricing/redis
 */
export const FREE_BANDWIDTH_BYTES = 10 * 1000 ** 3;
const SOURCE = 'https://upstash.com/pricing/redis';

/** The UTC calendar month holding the cutoff; Upstash bills monthly. */
export function monthWindow(cutoff: number) {
  const date = new Date(cutoff);
  return {
    kind: 'month' as const,
    startsAt: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString(),
    endsAt: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString(),
  };
}

/**
 * Measure the bandwidth of the free Redis databases.
 *
 * Each free database has its own 10 GB allowance, so the limits add up. One
 * unreadable counter makes the whole answer unverified rather than a partial
 * sum. An account with no database has consumed nothing: its one free
 * allowance is intact, not unverified. Storage is a gauge that a command does
 * not consume, so it is not part of this admission metric yet.
 */
export function upstashEvidence(
  stats: readonly UpstashDatabaseStats[],
  cutoff: number,
): CollectedAllowance {
  let used = 0;
  for (const stat of stats) {
    const bandwidth = stat.total_monthly_bandwidth;
    if (typeof bandwidth !== 'number' || !Number.isSafeInteger(bandwidth) || bandwidth < 0)
      throw new Error('Upstash returned an unreadable bandwidth counter');
    used += bandwidth;
  }
  const window = monthWindow(cutoff);
  return {
    source: SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + ALLOWANCE_STALE_AFTER_MS, Date.parse(window.endsAt)),
    metrics: [
      {
        metric: 'bandwidth',
        unit: 'bytes',
        limit: FREE_BANDWIDTH_BYTES * Math.max(stats.length, 1),
        used,
        window,
      },
    ],
  };
}

export const upstashCollector: ProviderCollector = {
  provider: 'upstash',
  capability: 'cache',
  fields: ['upstashEmail', 'upstashApiKey'],
  collect: async (credentials, cutoff) => {
    const email = credentials.upstashEmail!;
    const apiKey = credentials.upstashApiKey!;
    const fetchImpl = (input: string, init?: RequestInit) => globalThis.fetch(input, init);
    const databases = await listUpstashDatabases(fetchImpl, email, apiKey);
    const free = databases.filter((database) => database.type === 'free');
    // A paid-only account has no verified free allowance; an empty account has
    // consumed none of its one free database allowance.
    if (databases.length > 0 && free.length === 0) return undefined;
    const stats = await Promise.all(
      free.map((database) => upstashDatabaseStats(fetchImpl, email, apiKey, database.database_id)),
    );
    if (stats.some((stat) => stat === undefined)) return undefined;
    return upstashEvidence(stats as UpstashDatabaseStats[], cutoff);
  },
};
