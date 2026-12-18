import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { CloudflareZonesNetworkAdapter } from './cloudflare-zones.adapter';
import type { FetchLike } from '../http';
import { OracleCloudNetworkAdapter } from './oracle-cloud-vcn.adapter';

/** What every network adapter needs: Credentials and an injectable fetch. */
export type NetworkAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One network adapter's Provider plus its factory. */
export type NetworkAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: NetworkAdapterOptions) => CapabilityAdapter;
};

/**
 * Every network inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry by binding
 * each factory to its Provider's Credentials. A factory keeps the Credential
 * getter and fetch injectable, so tests never touch the network.
 */
export const NETWORK_ADAPTERS: readonly NetworkAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareZonesNetworkAdapter(options) },
  { provider: 'oracle-cloud', create: (options) => new OracleCloudNetworkAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every network adapter, each bound to its Provider's Credentials. */
export function createNetworkAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return NETWORK_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
