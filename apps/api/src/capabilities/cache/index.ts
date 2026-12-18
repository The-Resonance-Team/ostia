import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import type { FetchLike } from '../http';
import { CloudflareKvCacheAdapter } from './cloudflare-kv.adapter';
import { UpstashRedisCacheAdapter } from './upstash-redis.adapter';

/** What every cache adapter needs: Credentials and an injectable fetch. */
export type CacheAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One cache adapter's Provider plus its factory. */
export type CacheAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: CacheAdapterOptions) => CapabilityAdapter;
};

/**
 * Every cache inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry:
 * `CACHE_ADAPTERS.map((create) => create({ credentials }))`. A factory keeps
 * the Credential getter and fetch injectable, so tests never touch the network.
 */
export const CACHE_ADAPTERS: readonly CacheAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareKvCacheAdapter(options) },
  { provider: 'upstash', create: (options) => new UpstashRedisCacheAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every cache adapter, each bound to its Provider's Credentials. */
export function createCacheAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return CACHE_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
