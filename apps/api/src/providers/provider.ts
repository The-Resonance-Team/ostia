import {
  DISABLED_PROVIDER_NAMES,
  PROVIDER_NAMES,
  type ProviderInventoryEntry,
  type ProviderName,
} from '@ostia/contracts';
import { CLOUDFLARE_ONLY_QA } from '../config';

// The Provider vocabulary is part of the shared HTTP contract.
export { PROVIDER_NAMES };
export type { ProviderName };

const disabledProviders = new Set<string>(DISABLED_PROVIDER_NAMES);

/** Whether this build has withdrawn the Provider from service. */
export function isDisabledProvider(name: string): boolean {
  return disabledProviders.has(name);
}

/** Whether a wire value names a known Provider, disabled or not. */
export function isProviderName(value: string): value is ProviderName {
  return (PROVIDER_NAMES as readonly string[]).includes(value);
}

/**
 * The Providers this deployment serves: the vocabulary minus the temporarily
 * disabled ones, narrowed further by the Cloudflare-only QA switch. Routing,
 * settings and background checks use this list, so a disabled Provider is
 * never called even when its Credentials are still stored.
 */
export const activeProviderNames: readonly ProviderName[] = CLOUDFLARE_ONLY_QA
  ? ['cloudflare']
  : PROVIDER_NAMES.filter((name) => !disabledProviders.has(name));

export function isActiveProviderName(value: unknown): value is ProviderName {
  return typeof value === 'string' && (activeProviderNames as readonly string[]).includes(value);
}

/** What one Provider declares to the control center. */
export type Provider = ProviderInventoryEntry;

/** The wire shape of `GET /providers`: no secret material, ever. */
export type { ProviderInventoryEntry };
