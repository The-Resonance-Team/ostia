import type { CredentialAdapter } from '../../credentials/credentials';
import type { CapabilityAdapter } from '../../providers/capability-adapter';
import type { ProviderName } from '../../providers/provider';
import { GrafanaCloudMonitoringAdapter } from './grafana-cloud.adapter';
import type { FetchLike } from '../http';
import { OracleCloudMonitoringAdapter } from './oracle-cloud-alarms.adapter';
import { SentryMonitoringAdapter } from './sentry.adapter';

/** What every monitoring adapter needs: Credentials and an injectable fetch. */
export type MonitoringAdapterOptions = {
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  readonly fetch?: FetchLike;
};

/** One monitoring adapter's Provider plus its factory. */
export type MonitoringAdapterFactory = {
  readonly provider: ProviderName;
  readonly create: (options: MonitoringAdapterOptions) => CapabilityAdapter;
};

/**
 * Every monitoring inventory adapter, as factories.
 *
 * The orchestrator wires them into the Capability adapter registry:
 * `MONITORING_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }))`.
 * A factory keeps the Credential getter and fetch injectable, so tests never
 * touch the network.
 */
export const MONITORING_ADAPTERS: readonly MonitoringAdapterFactory[] = [
  { provider: 'sentry', create: (options) => new SentryMonitoringAdapter(options) },
  { provider: 'grafana-cloud', create: (options) => new GrafanaCloudMonitoringAdapter(options) },
  { provider: 'oracle-cloud', create: (options) => new OracleCloudMonitoringAdapter(options) },
];

/** The Credentials getter for one Provider. */
export type AdapterCredentials = (provider: ProviderName) => Pick<CredentialAdapter, 'get'>;

/** Build every monitoring adapter, each bound to its Provider's Credentials. */
export function createMonitoringAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
  return MONITORING_ADAPTERS.map(({ provider, create }) =>
    create({ credentials: resolve(provider) }),
  );
}
