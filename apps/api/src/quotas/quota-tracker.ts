import { Inject, Injectable, Optional } from '@nestjs/common';
import { DEFAULT_ACCOUNT, type AccountName } from '../credentials/credentials';
import { getHostedState, type QuotaState } from '../hosted-state';
import type { Capability } from '../providers/capability';
import { activeProviderNames, type ProviderName } from '../providers/provider';
import { TtlCache } from '../shared/ttl-cache';
import { ProviderAllowances } from './provider-allowances';
import type { QuotaSnapshot, QuotaUsage, QuotaUsageSource } from './quota';

import { QuotaCounter, quotaKey, usedQuota, type QuotaKey } from './quota-counter';

export const QUOTA_USAGE_SOURCES = 'QUOTA_USAGE_SOURCES';
export const QUOTA_CACHE_TTL_MS = 'QUOTA_CACHE_TTL_MS';
/** Injectable clock for tests; defaults to `Date.now`. */
export const QUOTA_CLOCK = 'QUOTA_CLOCK';
/** Injectable account directory: the account names of one Provider. */
export const QUOTA_ACCOUNT_DIRECTORY = 'QUOTA_ACCOUNT_DIRECTORY';

/** How long a usage source's answer is cached: 10 minutes by default. */
export const DEFAULT_QUOTA_CACHE_TTL_MS = 10 * 60 * 1000;

/** How long a Provider stays marked exhausted after a send failed on quota. */
export const EXHAUSTED_FOR_MS = 15 * 60 * 1000;

/**
 * Quota headroom per Provider and Capability.
 *
 * The headroom is the smallest remaining fraction across the usage sources
 * that answer for a Provider and Capability (a Provider adapter's usage API,
 * or the configured limits), minus the calls the local counter has recorded
 * since the source's window started. A source answer is cached for
 * `QUOTA_CACHE_TTL_MS`; the counter is read fresh every time.
 *
 * No answer from any source means unknown, and unknown counts as exhausted
 * (fail-closed): the router skips it.
 */
@Injectable()
export class QuotaTracker {
  private readonly cache: TtlCache<{ usage: QuotaUsage; source: string }>;
  private readonly exhausted: TtlCache<true>;

  constructor(
    private readonly counter: QuotaCounter,
    @Optional()
    @Inject(QUOTA_USAGE_SOURCES)
    private readonly sources: readonly QuotaUsageSource[] = [],
    @Optional()
    @Inject(QUOTA_CACHE_TTL_MS)
    private readonly ttlMs: number = DEFAULT_QUOTA_CACHE_TTL_MS,
    @Optional()
    @Inject(QUOTA_CLOCK)
    private readonly now: () => number = () => Date.now(),
    @Optional()
    @Inject(QUOTA_ACCOUNT_DIRECTORY)
    private readonly accountDirectory: (provider: ProviderName) => readonly AccountName[] = () => [
      DEFAULT_ACCOUNT,
    ],
    @Optional() private readonly measured?: ProviderAllowances,
  ) {
    this.cache = new TtlCache(this.ttlMs, this.now);
    this.exhausted = new TtlCache(EXHAUSTED_FOR_MS, this.now);
  }

  /** Headroom for one Provider Account and Capability; null means unknown. */
  async snapshot(
    provider: ProviderName,
    capability: Capability,
    account: AccountName = DEFAULT_ACCOUNT,
  ): Promise<QuotaSnapshot> {
    const scope = { provider, capability, account };
    const [snapshot] = await this.readSnapshots([scope]);
    return snapshot!;
  }

  /** Every registered Provider Account for one Capability. */
  snapshots(capability: Capability): Promise<QuotaSnapshot[]> {
    return this.snapshotsFor([capability]);
  }

  /** Read all requested capabilities against the same account directory and counters. */
  snapshotsFor(capabilities: readonly Capability[]): Promise<QuotaSnapshot[]> {
    const accounts = activeProviderNames.flatMap((provider) =>
      this.accountDirectory(provider).map((account) => ({ provider, account })),
    );
    return this.readSnapshots(
      capabilities.flatMap((capability) => accounts.map((scope) => ({ ...scope, capability }))),
    );
  }

  private async readSnapshots(scopes: readonly QuotaKey[]): Promise<QuotaSnapshot[]> {
    if (this.measured) {
      return Promise.all(
        scopes.map(async (scope) => {
          const result = await this.measured!.read(scope);
          if (!result) return { ...scope, headroomPercent: null, usage: null };
          const lowest = result.metrics.reduce((first, item) =>
            item.remaining / item.limit < first.remaining / first.limit ? item : first,
          );
          return {
            ...scope,
            usage: {
              limit: lowest.limit,
              used: lowest.limit - lowest.remaining,
              remaining: lowest.remaining,
            },
            headroomPercent: (lowest.remaining / lowest.limit) * 100,
            measurement: {
              source: result.evidence.source,
              observedAt: new Date(result.evidence.cutoff).toISOString(),
              expiresAt: new Date(result.evidence.expiresAt).toISOString(),
              resetsAt:
                result.metrics
                  .flatMap(({ window }) =>
                    window.kind !== 'rolling' && window.endsAt ? [window.endsAt] : [],
                  )
                  .toSorted()[0] ?? null,
              metrics: result.metrics,
            },
          };
        }),
      );
    }
    const loaded = await Promise.all(
      scopes.map(async (scope) => {
        const { provider, capability, account } = scope;
        const exhausted = this.exhausted.has(key(provider, capability, account));
        return {
          scope,
          exhausted,
          usage: exhausted ? undefined : await this.usage(provider, capability, account),
        };
      }),
    );
    const known = loaded.filter(({ usage }) => usage !== undefined);
    const hosted = getHostedState();
    const persisted =
      hosted && known.length > 0 ? await hosted.quotas(known.map(({ scope }) => scope)) : [];
    const counts = !hosted && known.length > 0 ? this.counter.snapshot() : {};
    let persistedIndex = 0;
    return loaded.map(({ scope, exhausted, usage }) => {
      const state = hosted && usage !== undefined ? persisted[persistedIndex++] : undefined;
      return quotaSnapshot(scope, usage, exhausted, state, usedQuota(counts, scope));
    });
  }

  async admit(snapshot: QuotaSnapshot, attempt: string, amounts?: Record<string, number>) {
    if (!snapshot.usage || snapshot.usage.remaining <= 0) return false;
    if (this.measured)
      return this.measured.reserve(snapshot, attempt, amounts ?? this.measured.amounts(snapshot));
    const state = getHostedState();
    return (
      !state ||
      state.reserve(snapshot.provider, snapshot.capability, snapshot.usage.limit, snapshot.account)
    );
  }

  async confirm(snapshot: QuotaSnapshot, attempt: string, actual?: number) {
    await this.measured?.confirm(snapshot, attempt, actual);
  }

  async release(snapshot: QuotaSnapshot, attempt: string) {
    await this.measured?.release(snapshot, attempt);
  }

  refresh(force = false, scope?: QuotaKey) {
    return this.measured?.refresh(force, scope) ?? Promise.resolve(0);
  }

  /** A routed request succeeded: count it. */
  recordUse(
    provider: ProviderName,
    capability: Capability,
    account: AccountName = DEFAULT_ACCOUNT,
  ): void {
    // The hosted reservation already counted the attempt.
    if (!this.measured && !getHostedState()) this.counter.increment(provider, capability, account);
  }

  /** A send hit the Provider's quota: skip it until the marker expires. */
  async markExhausted(
    provider: ProviderName,
    capability: Capability,
    account: AccountName = DEFAULT_ACCOUNT,
  ): Promise<void> {
    if (this.measured) {
      await this.measured.exhaust({ provider, capability, account });
      return;
    }
    this.exhausted.set(key(provider, capability, account), true);
    this.cache.delete(key(provider, capability, account));
    await getHostedState()?.exhaust(provider, capability, account);
  }

  source(provider: ProviderName, capability: Capability, account: AccountName): string | null {
    if (this.measured) return null;
    return this.cache.get(key(provider, capability, account))?.source ?? null;
  }

  private async usage(
    provider: ProviderName,
    capability: Capability,
    account: AccountName,
  ): Promise<QuotaUsage | undefined> {
    const cacheKey = key(provider, capability, account);
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) return cached.usage;

    const answers = await Promise.all(
      this.sources.map((source) =>
        source
          .fetchUsage(provider, capability, account)
          .then((usage) => (usage === undefined ? undefined : { ...usage, source: source.name }))
          .catch(() => undefined),
      ),
    );
    const known = answers.filter((answer) => answer !== undefined);
    if (known.length === 0) return undefined;

    const limit = Math.min(...known.map((answer) => answer.limit));
    const used = Math.max(...known.map((answer) => answer.used));
    const usage: QuotaUsage = { limit, used, remaining: Math.max(0, limit - used) };
    this.cache.set(cacheKey, {
      usage,
      source: [...new Set(known.map((answer) => answer.source))].join(', '),
    });
    return usage;
  }
}

const key = quotaKey;

function quotaSnapshot(
  scope: QuotaKey,
  usage: QuotaUsage | undefined,
  exhausted: boolean,
  state: QuotaState | undefined,
  localUsed: number,
): QuotaSnapshot {
  if (exhausted || state?.exhausted) {
    return { ...scope, headroomPercent: 0, usage: { limit: 0, used: 0, remaining: 0 } };
  }
  if (usage === undefined) return { ...scope, headroomPercent: null, usage: null };
  const used = Math.max(usage.used, state?.used ?? localUsed);
  const remaining = Math.max(0, usage.limit - used);
  return {
    ...scope,
    headroomPercent: usage.limit > 0 ? (remaining / usage.limit) * 100 : 0,
    usage: { limit: usage.limit, used, remaining },
  };
}
