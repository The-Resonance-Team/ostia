import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { CloudflareWorkersComputeAdapter } from './cloudflare-workers.adapter';
import { GithubActionsComputeAdapter } from './github-actions.adapter';
import type { FetchLike } from '../http';
import { OracleCloudComputeAdapter } from './oracle-cloud-instances.adapter';
import { SupabaseEdgeFunctionsAdapter } from './supabase-edge-functions.adapter';
import { VercelDeploymentsAdapter } from './vercel-deployments.adapter';

/** What every compute adapter needs: Credentials and an injectable fetch. */
export type ComputeAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One compute adapter's Provider plus its factory. */
export type ComputeAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: ComputeAdapterOptions) => CapabilityAdapter;
};

/**
 * Every compute inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry by binding
 * each factory to its Provider's Credentials. A factory keeps the Credential
 * getter and fetch injectable, so tests never touch the network.
 */
export const COMPUTE_ADAPTERS: readonly ComputeAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareWorkersComputeAdapter(options) },
  { provider: 'vercel', create: (options) => new VercelDeploymentsAdapter(options) },
  { provider: 'supabase', create: (options) => new SupabaseEdgeFunctionsAdapter(options) },
  { provider: 'github', create: (options) => new GithubActionsComputeAdapter(options) },
  { provider: 'oracle-cloud', create: (options) => new OracleCloudComputeAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every compute adapter, each bound to its Provider's Credentials. */
export function createComputeAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return COMPUTE_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
