import type { QuotaSnapshot, QuotaUsage } from '@ostia/contracts';
import type { AccountName } from '../credentials/credentials';
import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';

// The usage and snapshot shapes are part of the shared HTTP contract.
export type { QuotaSnapshot, QuotaUsage };

/**
 * What one usage source can answer about one Provider and Capability.
 *
 * The v1 source is the configured limits (`ConfigQuotaSource`); a Provider
 * whose usage API exists plugs in as another source without touching the
 * router. Sources are combined: the smallest limit and largest used count win.
 */
export type QuotaUsageSource = {
  /** A stable name for the source, e.g. `config`. */
  readonly name: string;
  /**
   * One Account's usage for one Capability, or undefined when the source
   * has no data - an unknown quota, which the router treats as exhausted.
   */
  fetchUsage(
    provider: ProviderName,
    capability: Capability,
    account: AccountName,
  ): Promise<QuotaUsage | undefined>;
};
