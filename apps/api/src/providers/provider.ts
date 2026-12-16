import {
  PROVIDER_NAMES,
  type ProviderInventoryEntry,
  type ProviderName,
} from '@ostia/contracts';
import { CLOUDFLARE_ONLY_QA } from '../config';

// The Provider vocabulary is part of the shared HTTP contract.
export { PROVIDER_NAMES };
export type { ProviderName };

/** Whether a wire value names a known Provider. */
export function isProviderName(value: string): value is ProviderName {
  return (PROVIDER_NAMES as readonly string[]).includes(value);
}

export const activeProviderNames: readonly ProviderName[] = CLOUDFLARE_ONLY_QA
  ? ['cloudflare']
  : PROVIDER_NAMES;

export function isActiveProviderName(value: unknown): value is ProviderName {
  return typeof value === 'string' && (activeProviderNames as readonly string[]).includes(value);
}

/** What one Provider declares to the control center. */
export type Provider = ProviderInventoryEntry;

/** The wire shape of `GET /providers`: no secret material, ever. */
export type { ProviderInventoryEntry };
