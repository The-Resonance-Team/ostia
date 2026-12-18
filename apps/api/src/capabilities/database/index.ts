import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { D1DatabaseAdapter } from './cloudflare-d1.adapter';
import type { FetchLike } from '../http';
import { AtlasDatabaseAdapter } from './mongodb-atlas.adapter';
import { NeonDatabaseAdapter } from './neon.adapter';
import { OracleCloudDatabaseAdapter } from './oracle-cloud-databases.adapter';
import { SupabaseDatabaseAdapter } from './supabase.adapter';
import { TursoDatabaseAdapter } from './turso.adapter';

/** What every database adapter needs: Credentials and an injectable fetch. */
export type DatabaseAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One database adapter's Provider plus its factory. */
export type DatabaseAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: DatabaseAdapterOptions) => CapabilityAdapter;
};

/**
 * Every database inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry by binding
 * each factory to its Provider's Credentials. A factory keeps the Credential
 * getter and fetch injectable, so tests never touch the network.
 */
export const DATABASE_ADAPTERS: readonly DatabaseAdapterFactory[] = [
  { provider: 'neon', create: (options) => new NeonDatabaseAdapter(options) },
  { provider: 'supabase', create: (options) => new SupabaseDatabaseAdapter(options) },
  { provider: 'turso', create: (options) => new TursoDatabaseAdapter(options) },
  { provider: 'mongodb-atlas', create: (options) => new AtlasDatabaseAdapter(options) },
  { provider: 'cloudflare', create: (options) => new D1DatabaseAdapter(options) },
  { provider: 'oracle-cloud', create: (options) => new OracleCloudDatabaseAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every database adapter, each bound to its Provider's Credentials. */
export function createDatabaseAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return DATABASE_ADAPTERS.map(({ provider, create }) =>
    create({ credentials: resolve(provider) }),
  );
}
