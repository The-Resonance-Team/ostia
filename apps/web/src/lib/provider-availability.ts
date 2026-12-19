import { DISABLED_PROVIDER_NAMES } from '@ostia/contracts';

const disabledProviders = new Set<string>(DISABLED_PROVIDER_NAMES);

/**
 * Whether a Provider is temporarily withdrawn from service.
 *
 * A disabled Provider keeps its code, tests and components, but its routes
 * render the not-found page and its Accounts are hidden. The reason and the re-enable
 * procedure are in docs/architecture/module-boundaries.md.
 */
export function isProviderDisabled(name: string): boolean {
  return disabledProviders.has(name);
}
