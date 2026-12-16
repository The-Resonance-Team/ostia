/**
 * A bounded in-memory cache with a per-entry TTL and single-flight loading.
 *
 * Two dashboard reads of the same Provider answer must cause at most one
 * upstream request: `load` coalesces concurrent callers of one key onto the
 * same promise. Entries expire after the TTL, a failed load is never cached,
 * and the map is bounded (expired entries first, then insertion order) so a
 * long-lived process cannot grow it without limit.
 */
export class TtlCache<V> {
  private readonly entries = new Map<string, { value: V; expiresAt: number }>();
  private readonly inflight = new Map<string, Promise<V>>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = () => Date.now(),
    private readonly maxEntries = 500,
  ) {}

  /** The live value for one key, or undefined when it is absent or expired. */
  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt > this.now()) return entry.value;
    this.entries.delete(key);
    return undefined;
  }

  /** Whether one key holds a live value. */
  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /** Store one value under one key, refreshing its insertion order. */
  set(key: string, value: V, ttlMs = this.ttlMs): void {
    this.entries.delete(key);
    this.prune();
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  /**
   * Return the live value for one key, or load it once.
   *
   * Concurrent callers of the same key share one loader promise. The result
   * is cached only when the loader resolves; a rejection propagates to every
   * caller and leaves the key empty for the next attempt.
   */
  load(key: string, loader: () => Promise<V>): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const pending = this.inflight.get(key);
    if (pending !== undefined) return pending;
    const promise = loader()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  /** Drop expired entries, then the oldest, until a new entry fits. */
  private prune(): void {
    if (this.entries.size < this.maxEntries) return;
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
