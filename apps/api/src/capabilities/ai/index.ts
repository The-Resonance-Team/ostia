import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { WorkersAiAdapter } from './cloudflare-workers-ai.adapter';
import { Context7AiAdapter } from './context7-ai.adapter';
import type { FetchLike } from '../http';

/** What every ai adapter needs: Credentials and an injectable fetch. */
export type AiAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One ai adapter's Provider plus its factory. */
export type AiAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: AiAdapterOptions) => CapabilityAdapter;
};

/**
 * Every ai inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry by binding
 * each factory to its Provider's Credentials. A factory keeps the Credential
 * getter and fetch injectable, so tests never touch the network.
 */
export const AI_ADAPTERS: readonly AiAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new WorkersAiAdapter(options) },
  { provider: 'context7', create: (options) => new Context7AiAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every ai adapter, each bound to its Provider's Credentials. */
export function createAiAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return AI_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
