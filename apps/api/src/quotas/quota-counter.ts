import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';
import { DEFAULT_ACCOUNT, type AccountName } from '../credentials/credentials';
import { JsonFile } from '../json-file';

/** One Provider Account and Capability, as a counter key. */
export type QuotaKey = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly capability: Capability;
};

/** Calls used per Provider Account and Capability since the window started. */
export type QuotaCounts = Readonly<Record<string, number>>;

/** The default window: 30 days, the shortest common free-tier month. */
export const DEFAULT_QUOTA_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** The stable identity of one counter row. */
export function quotaKey(
  provider: ProviderName,
  capability: Capability,
  account: AccountName = DEFAULT_ACCOUNT,
): string {
  return `${provider}:${account}:${capability}`;
}

/** The pre-account key, kept readable for the default Account. */
function legacyKey(provider: ProviderName, capability: Capability): string {
  return `${provider}:${capability}`;
}

/** What the counter stores: the window start and the used count per key. */
type CounterDocument = {
  windowStartedAt: string;
  counts: Record<string, number>;
};

function isCounterDocument(value: unknown): value is CounterDocument {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { windowStartedAt?: unknown; counts?: unknown };
  return (
    typeof candidate.windowStartedAt === 'string' &&
    typeof candidate.counts === 'object' &&
    candidate.counts !== null
  );
}

/** Used calls for one key, falling back to the pre-account row of the default Account. */
export function usedQuota(
  counts: QuotaCounts,
  { provider, capability, account }: QuotaKey,
): number {
  return (
    counts[quotaKey(provider, capability, account)] ??
    (account === DEFAULT_ACCOUNT ? counts[legacyKey(provider, capability)] : undefined) ??
    0
  );
}

/**
 * The local Control counter: one used call per routed request, persisted so a
 * restart does not return a Provider its allowance.
 *
 * The window rolls after `windowMs`; a corrupt document starts a fresh
 * window instead of crashing the API. Provider measurements remain the
 * baseline (ADR 0011) - this counter only projects use after the last
 * measurement.
 */
export class QuotaCounter {
  private readonly file: JsonFile<CounterDocument>;

  constructor(
    filePath: string,
    private readonly now: () => Date = () => new Date(),
    private readonly windowMs = DEFAULT_QUOTA_WINDOW_MS,
  ) {
    this.file = new JsonFile<CounterDocument>(
      filePath,
      () => this.fresh(),
      (raw) => (isCounterDocument(raw) ? raw : undefined),
    );
  }

  private fresh(): CounterDocument {
    return { windowStartedAt: this.now().toISOString(), counts: {} };
  }

  private rollWindow(): void {
    const started = Date.parse(this.file.get().windowStartedAt);
    if (Number.isNaN(started) || this.now().getTime() - started >= this.windowMs)
      this.file.set(this.fresh());
  }

  /** The active window's counts, read once for a set of calculations. */
  snapshot(): QuotaCounts {
    this.rollWindow();
    return this.file.get().counts;
  }

  /** When the current counting window started. */
  windowStartedAt(): Date {
    this.rollWindow();
    return new Date(this.file.get().windowStartedAt);
  }

  used(provider: ProviderName, capability: Capability, account: AccountName = DEFAULT_ACCOUNT) {
    return usedQuota(this.snapshot(), { provider, capability, account });
  }

  /** Records one routed request and returns the new used count. */
  increment(
    provider: ProviderName,
    capability: Capability,
    account: AccountName = DEFAULT_ACCOUNT,
  ): number {
    this.rollWindow();
    const key = quotaKey(provider, capability, account);
    const document = this.file.update((current) => ({
      ...current,
      counts: {
        ...current.counts,
        [key]: usedQuota(current.counts, { provider, capability, account }) + 1,
      },
    }));
    return document.counts[key]!;
  }
}
