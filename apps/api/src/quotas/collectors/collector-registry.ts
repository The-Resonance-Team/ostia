import { Injectable } from '@nestjs/common';
import type { Capability } from '../../providers/capability';
import type { ProviderName } from '../../providers/provider';
import type { ProviderCollector } from './allowance';
import { context7Collector } from './context7.collector';
import { firecrawlCollector } from './firecrawl.collector';
import { resendCollector } from './resend.collector';
import { upstashCollector } from './upstash.collector';

/** Every collector this build registers: one module per measured Provider. */
const BUILT_IN: readonly ProviderCollector[] = [
  context7Collector,
  firecrawlCollector,
  resendCollector,
  upstashCollector,
];

/**
 * The one list of quota collectors.
 *
 * A caller asks for a (Provider, Capability) pair or iterates the registry for
 * one refresh pass. A second collector for the same pair is a boot error, the
 * same contract as the Provider and Credential registries; a new Provider adds
 * its collector module and one entry above, never a branch in allowance code.
 */
@Injectable()
export class CollectorRegistry {
  private readonly collectors = new Map<string, ProviderCollector>();

  constructor() {
    for (const collector of BUILT_IN) this.register(collector);
  }

  register(collector: ProviderCollector): void {
    const key = `${collector.provider}:${collector.capability}`;
    if (this.collectors.has(key))
      throw new Error(`A quota collector is already registered for "${key}"`);
    this.collectors.set(key, collector);
  }

  /** The collector for one Provider and Capability, or undefined when none exists. */
  find(provider: ProviderName, capability: Capability): ProviderCollector | undefined {
    return this.collectors.get(`${provider}:${capability}`);
  }

  /** Every registered collector, for one refresh pass. */
  list(): ProviderCollector[] {
    return [...this.collectors.values()];
  }
}
