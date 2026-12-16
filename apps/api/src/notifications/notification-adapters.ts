import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AccountName } from '../credentials/credentials';
import type { ProviderName } from '../providers/provider';
import type { NotificationAdapter } from './notification';

export const NOTIFICATION_ADAPTERS = 'NOTIFICATION_ADAPTERS';

/**
 * Every notification adapter, keyed by Provider.
 *
 * One adapter per Provider, like Credential adapters: a second adapter for the
 * same Provider is a boot error, not a silent override.
 */
@Injectable()
export class NotificationAdapters {
  private readonly adapters = new Map<ProviderName, NotificationAdapter>();

  constructor(
    @Optional() @Inject(NOTIFICATION_ADAPTERS) adapters: readonly NotificationAdapter[] = [],
  ) {
    for (const adapter of adapters) {
      this.register(adapter);
    }
  }

  register(adapter: NotificationAdapter): void {
    if (this.adapters.has(adapter.provider)) {
      throw new Error(`A notification adapter is already registered for "${adapter.provider}"`);
    }
    this.adapters.set(adapter.provider, adapter);
  }

  find(provider: ProviderName): NotificationAdapter | undefined {
    return this.adapters.get(provider);
  }

  /** Every adapter that can genuinely send right now, for one Account when given. */
  configured(account?: AccountName): NotificationAdapter[] {
    return [...this.adapters.values()].filter((adapter) => adapter.isConfigured(account));
  }
}
