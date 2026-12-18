import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AccountName } from '../credentials/credentials';
import { TtlCache } from '../shared/ttl-cache';
import type { Capability } from './capability';
import {
  capabilityAdapterKey,
  type CapabilityAdapter,
  type InventoryReport,
} from './capability-adapter';
import type { ProviderName } from './provider';

/** The token under which the registered adapters are injected. */
export const CAPABILITY_ADAPTERS = 'CAPABILITY_ADAPTERS';

/** How long one Provider inventory answer is reused: Provider reads are the expensive part. */
export const INVENTORY_CACHE_TTL_MS = 60_000;

/**
 * Every Capability adapter, keyed by `(provider, capability)`.
 *
 * One adapter per pair: a second registration for the same pair is a boot
 * error, not a silent override - the same contract as the Credential and
 * notification adapter registries. The registry is the single place the
 * control center asks "what can this Provider do for this Capability, and at
 * which depth".
 */
@Injectable()
export class CapabilityAdapterRegistry {
  private readonly adapters = new Map<string, CapabilityAdapter>();
  private readonly inventoryCache = new TtlCache<InventoryReport>(INVENTORY_CACHE_TTL_MS);

  constructor(
    @Optional()
    @Inject(CAPABILITY_ADAPTERS)
    adapters: readonly CapabilityAdapter[] = [],
  ) {
    for (const adapter of adapters) {
      this.register(adapter);
    }
  }

  register(adapter: CapabilityAdapter): void {
    const key = capabilityAdapterKey(adapter);
    if (this.adapters.has(key)) {
      throw new Error(`A Capability adapter is already registered for "${key}"`);
    }
    this.adapters.set(key, adapter);
  }

  /** The adapter for one Provider and Capability, or undefined. */
  find(provider: ProviderName, capability: Capability): CapabilityAdapter | undefined {
    return this.adapters.get(`${provider}:${capability}`);
  }

  /** Every registered adapter. */
  list(): CapabilityAdapter[] {
    return [...this.adapters.values()];
  }

  /**
   * The inventory of one Provider, Capability and Account, or undefined
   * without an adapter.
   *
   * Answers are cached briefly and concurrent readers of one key share a
   * single Provider request, so a dashboard refresh never multiplies upstream
   * calls. A failed read is not cached.
   */
  inventory(
    provider: ProviderName,
    capability: Capability,
    account?: AccountName,
    options?: {
      includeRegions?: boolean;
      credentialVersion?: string;
      onRead?: (report: InventoryReport) => Promise<void>;
    },
  ): Promise<InventoryReport> | undefined {
    const adapter = this.find(provider, capability);
    if (!adapter) return undefined;
    const key = JSON.stringify([
      provider,
      capability,
      account ?? 'default',
      options?.includeRegions === true,
      options?.credentialVersion,
    ]);
    return this.inventoryCache.load(key, async () => {
      const report = await adapter.inventory(account, { includeRegions: options?.includeRegions });
      await options?.onRead?.(report);
      return report;
    });
  }
}
