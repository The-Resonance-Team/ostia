import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import type { FetchLike } from '../http';
import { CloudflareQueuesQueueAdapter } from './cloudflare-queues.adapter';
import { UpstashQstashQueueAdapter } from './upstash-qstash.adapter';

/** What every queue adapter needs: Credentials and an injectable fetch. */
export type QueueAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One queue adapter's Provider plus its factory. */
export type QueueAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: QueueAdapterOptions) => CapabilityAdapter;
};

/**
 * Every queue inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry:
 * `QUEUE_ADAPTERS.map((create) => create({ credentials }))`. A factory keeps
 * the Credential getter and fetch injectable, so tests never touch the network.
 */
export const QUEUE_ADAPTERS: readonly QueueAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareQueuesQueueAdapter(options) },
  { provider: 'upstash', create: (options) => new UpstashQstashQueueAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every queue adapter, each bound to its Provider's Credentials. */
export function createQueueAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return QUEUE_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
