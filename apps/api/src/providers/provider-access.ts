import type { Capability } from './capability';
import type { ProviderName } from '@ostia/contracts';

/**
 * What the Credential layer reports about one Provider right now.
 *
 * Adapters answer this per Provider in Waves 3-5. Until then the default has
 * no Credentials: the directory says so instead of inventing a configuration.
 */
export type ProviderFacts = {
  /** At least one Credential field is stored for the Provider. */
  readonly configured: boolean;
  /** The Provider rejected the stored Credentials (401/403), not a network error. */
  readonly rejected: boolean;
  /** Capabilities whose access was verified, e.g. by a bounded read. */
  readonly readyCapabilities: readonly Capability[];
};

/** The port a Provider module implements to report its Credential facts. */
export type ProviderAccess = {
  facts(provider: ProviderName, capabilities: readonly Capability[]): ProviderFacts;
};

/** The honest default: no Credentials are known to the composition root. */
export class NoProviderAccess implements ProviderAccess {
  facts(): ProviderFacts {
    return { configured: false, rejected: false, readyCapabilities: [] };
  }
}
