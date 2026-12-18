import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { CloudflareVectorizeAdapter } from './cloudflare-vectorize.adapter';
import { UpstashVectorAdapter } from './upstash-vector.adapter';
import { FirecrawlSearchAdapter } from './firecrawl-search.adapter';
import type { FetchLike } from '../http';

/** What every search adapter needs: Credentials and an injectable fetch. */
export type SearchAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One search adapter's Provider plus its factory. */
export type SearchAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: SearchAdapterOptions) => CapabilityAdapter;
};

/**
 * Every search inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry by binding
 * each factory to its Provider's Credentials. A factory keeps the Credential
 * getter and fetch injectable, so tests never touch the network.
 */
export const SEARCH_ADAPTERS: readonly SearchAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareVectorizeAdapter(options) },
  { provider: 'firecrawl', create: (options) => new FirecrawlSearchAdapter(options) },
  { provider: 'upstash', create: (options) => new UpstashVectorAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every search adapter, each bound to its Provider's Credentials. */
export function createSearchAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return SEARCH_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
