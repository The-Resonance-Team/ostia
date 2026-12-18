import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { CloudflareD1ProvisionAdapter } from './cloudflare-d1.adapter';
import { CloudflareKvProvisionAdapter } from './cloudflare-kv.adapter';
import { CloudflareQueuesProvisionAdapter } from './cloudflare-queues.adapter';
import { CloudflareR2ProvisionAdapter } from './cloudflare-r2.adapter';
import type { FetchLike } from '../http';

/** What every provision adapter needs: Credentials and an injectable fetch. */
export type ProvisionAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One provision adapter's Provider plus its factory. */
export type ProvisionAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: ProvisionAdapterOptions) => CapabilityAdapter;
};

/**
 * Every Cloudflare provision adapter, as factories.
 *
 * Each adapter has a Provision depth for the resource kind it owns: a D1
 * database (database), an R2 bucket (storage), a KV namespace (cache) and a
 * Queue (queue). The orchestrator wires them into the Capability adapter
 * registry by binding each factory to Cloudflare's Credentials; the registry
 * is keyed by `(provider, capability)`, so one adapter per Capability.
 */
export const PROVISION_ADAPTERS: readonly ProvisionAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareD1ProvisionAdapter(options) },
  { provider: 'cloudflare', create: (options) => new CloudflareR2ProvisionAdapter(options) },
  { provider: 'cloudflare', create: (options) => new CloudflareKvProvisionAdapter(options) },
  { provider: 'cloudflare', create: (options) => new CloudflareQueuesProvisionAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every provision adapter, each bound to its Provider's Credentials. */
export function createProvisionAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return PROVISION_ADAPTERS.map(({ provider, create }) =>
    create({ credentials: resolve(provider) }),
  );
}
