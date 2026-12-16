import type { Provider } from '@/lib/control-api';
import type { ConnectionDirectory } from '../model';

/** Every connected Account for a Provider: settings metadata plus configured surfaces. */
export function accountNames(directory: ConnectionDirectory, provider: Provider['name']): string[] {
  const names = new Set<string>();
  if (provider === 'cloudflare')
    for (const entry of directory.cloudflare?.accounts ?? []) names.add(entry.account);
  for (const entry of directory.accounts)
    if (entry.provider === provider && (entry.account !== 'default' || entry.email || entry.note))
      names.add(entry.account);
  for (const entry of directory.connections)
    if (
      entry.provider === provider &&
      (entry.configured || entry.fields.some(({ configured }) => configured))
    )
      names.add(entry.account);
  return [...names].toSorted();
}

/** One Provider's service rows and the connections behind each Service. */
export function providerConnections(directory: ConnectionDirectory, provider: Provider['name']) {
  return directory.connections.filter((entry) => entry.provider === provider);
}

/** Services with at least one configured Account, out of declared Capabilities. */
export function serviceCoverage(provider: Provider, directory: ConnectionDirectory) {
  const connections = providerConnections(directory, provider.name);
  const ready = provider.capabilities.filter((capability) =>
    connections.some((entry) => entry.capability === capability && entry.configured),
  ).length;
  return { ready, total: provider.capabilities.length };
}
