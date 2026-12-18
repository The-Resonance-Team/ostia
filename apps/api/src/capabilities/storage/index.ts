import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import type { FetchLike } from '../http';
import { CloudflareR2StorageAdapter } from './cloudflare-r2.adapter';
import { OracleCloudStorageAdapter } from './oracle-cloud-buckets.adapter';
import { SupabaseBucketsStorageAdapter } from './supabase-buckets.adapter';

/** What every storage adapter needs: Credentials and an injectable fetch. */
export type StorageAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One storage adapter's Provider plus its factory. */
export type StorageAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: StorageAdapterOptions) => CapabilityAdapter;
};

/**
 * Every storage inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry:
 * `STORAGE_ADAPTERS.map((create) => create({ credentials }))`. A factory keeps
 * the Credential getter and fetch injectable, so tests never touch the network.
 */
export const STORAGE_ADAPTERS: readonly StorageAdapterFactory[] = [
  { provider: 'cloudflare', create: (options) => new CloudflareR2StorageAdapter(options) },
  { provider: 'supabase', create: (options) => new SupabaseBucketsStorageAdapter(options) },
  { provider: 'oracle-cloud', create: (options) => new OracleCloudStorageAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every storage adapter, each bound to its Provider's Credentials. */
export function createStorageAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return STORAGE_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
}
