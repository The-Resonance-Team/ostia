import { Injectable } from '@nestjs/common';
import type { UpstashBandwidthMetric, UpstashBandwidthReport } from '@ostia/contracts';
import type { UpstashAccountDocument } from '../connection/account';
import {
  UPSTASH_API_BASE,
  listUpstashDatabases,
  upstashManagementJson,
  type UpstashFetch,
} from '../connection/http';

/**
 * The free Redis plan allows 10 GB of bandwidth per month per database.
 * https://upstash.com/pricing/redis
 */
export const FREE_BANDWIDTH_BYTES = 10 * 1000 ** 3;

export type UpstashBandwidthOptions = {
  readonly fetch?: UpstashFetch;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
};

/** The UTC calendar month holding the cutoff; Upstash bills monthly. */
export function monthWindow(cutoff: number) {
  const date = new Date(cutoff);
  return {
    startsAt: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString(),
    endsAt: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString(),
  };
}

/**
 * The bandwidth counter of every free Redis database in scope.
 *
 * An unreadable counter is never zero: the whole answer stays unmeasured
 * rather than summing a partial set. An account with no database has consumed
 * nothing, so one free allowance is intact, not unverified. A paid-only
 * account has no verified free allowance at all.
 */
@Injectable()
export class UpstashBandwidthService {
  private readonly fetchImpl: UpstashFetch;
  private readonly timeoutMs: number;
  private readonly now: () => Date;

  constructor(options: UpstashBandwidthOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.now = options.now ?? (() => new Date());
  }

  async bandwidth(document: UpstashAccountDocument): Promise<UpstashBandwidthReport> {
    const base = {
      fetchImpl: this.fetchImpl,
      email: document.management.email,
      apiKey: document.management.apiKey,
      timeoutMs: this.timeoutMs,
    };
    const databases = await listUpstashDatabases(base);
    const scoped = databases.filter(
      (database) =>
        (document.scope.databaseId === undefined ||
          document.scope.databaseId === database.database_id) &&
        (document.scope.region === undefined || database.region === document.scope.region),
    );
    const free = scoped.filter((database) => database.type === 'free');
    const window = monthWindow(this.now().getTime());
    const empty = {
      configured: true,
      databases: [] as UpstashBandwidthMetric[],
      window,
      collectedAt: this.now().toISOString(),
    };
    if (scoped.length > 0 && free.length === 0)
      return {
        ...empty,
        measured: false,
        usedBytes: null,
        limitBytes: null,
        headroomPercent: null,
        reason: 'No free Redis database is in scope; the free allowance is unverified.',
      };
    if (free.length === 0)
      return {
        ...empty,
        measured: true,
        usedBytes: 0,
        limitBytes: FREE_BANDWIDTH_BYTES,
        headroomPercent: 100,
      };
    const stats = await Promise.all(
      free.map(async (database) => {
        try {
          const { value } = await upstashManagementJson<Record<string, unknown>>({
            ...base,
            url: `${UPSTASH_API_BASE}/redis/stats/${encodeURIComponent(database.database_id)}`,
            operation: 'Upstash Redis database stats',
            service: 'redis',
          });
          // A counter that is absent or not a number is unreadable, not zero:
          // an answer we cannot read must never look like a full allowance.
          const counter = value?.total_monthly_bandwidth;
          return {
            database,
            counter:
              typeof counter === 'number' && Number.isFinite(counter) && counter >= 0
                ? counter
                : undefined,
          };
        } catch {
          return { database, counter: undefined };
        }
      }),
    );
    const unreadable = stats.filter(({ counter }) => counter === undefined);
    if (unreadable.length > 0)
      return {
        ...empty,
        measured: false,
        usedBytes: null,
        limitBytes: null,
        headroomPercent: null,
        reason: `Upstash did not return the bandwidth counter for ${unreadable.length} database(s); the allowance is unverified.`,
      };
    const metrics: UpstashBandwidthMetric[] = stats.flatMap(({ database, counter }) => {
      if (counter === undefined) return [];
      return [
        {
          databaseId: database.database_id,
          databaseName: database.database_name,
          usedBytes: counter,
          limitBytes: FREE_BANDWIDTH_BYTES,
          headroomPercent: headroom(counter, FREE_BANDWIDTH_BYTES),
          paid: false,
        },
      ];
    });
    const usedBytes = metrics.reduce((sum, metric) => sum + metric.usedBytes, 0);
    const limitBytes = FREE_BANDWIDTH_BYTES * metrics.length;
    return {
      configured: true,
      measured: true,
      usedBytes,
      limitBytes,
      headroomPercent: headroom(usedBytes, limitBytes),
      databases: metrics,
      window,
      collectedAt: this.now().toISOString(),
    };
  }
}

function headroom(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - used / limit) * 1000) / 10));
}
