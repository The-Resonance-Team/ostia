import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { ociGet } from '../oci-signature';
import { providerCompartment, requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';
import { listOracleCloudCosts } from './oracle-cloud-costs';

/** The page size the lists request (the API default is 1000). */
const LIMIT = 100;

/** The Monitoring host: the SDK's `https://telemetry.{region}.{secondLevelDomain}`. */
export const OCI_MONITORING_HOST = (region: string) =>
  `https://telemetry.${region}.oraclecloud.com`;

/** The Monitoring API version segment. */
export const OCI_MONITORING_API_VERSION = '20180401';

/** The Logging host: the SDK's `https://logging.{region}.{secondLevelDomain}`. */
export const OCI_LOGGING_HOST = (region: string) => `https://logging.${region}.oci.oraclecloud.com`;

/** The Logging API version segment. */
export const OCI_LOGGING_API_VERSION = '20200531';

/** The APM control-plane host: the SDK's `https://apm-cp.{region}.oci.oraclecloud.com`. */
export const OCI_APM_HOST = (region: string) => `https://apm-cp.${region}.oci.oraclecloud.com`;

/** The dashboard-service host: `https://dashboard.{region}.oci.oraclecloud.com`. */
export const OCI_DASHBOARD_HOST = (region: string) =>
  `https://dashboard.${region}.oci.oraclecloud.com`;

/** The dashboard-service API version segment. */
export const OCI_DASHBOARD_API_VERSION = '20210731';

/** The APM control-plane API version segment. */
export const OCI_APM_API_VERSION = '20200630';

/** The fields every OCI list resource shares, as the adapter reads them. */
type Named = {
  readonly id: string;
  readonly displayName?: string;
  readonly compartmentId?: string;
};

/** One alarm as `GET /20180401/alarms` returns it, trimmed to the fields the adapter reads. */
type AlarmSummary = Named & {
  readonly severity?: string;
  readonly lifecycleState?: string;
  readonly isEnabled?: boolean;
};

/** One log group as `GET /20200531/logGroups` returns it, trimmed. */
type LogGroup = Named & {
  readonly lifecycleState?: string;
};

/** One APM domain as `GET /20200630/apmDomains` returns it, trimmed. */
type ApmDomain = Named & {
  readonly lifecycleState?: string;
};

/** One dashboard group as `GET /20210731/dashboardGroups` returns it, trimmed. */
type DashboardGroup = Named & {
  readonly lifecycleState?: string;
};

/** One dashboard as `GET /20210731/dashboards` returns it, trimmed. */
type Dashboard = Named & {
  readonly lifecycleState?: string;
  readonly dashboardGroupId?: string;
};

/** Unwrap an OCI list answer: some services return an array, others an `{ items }` collection. */
function readItems<T>(body: unknown): readonly T[] {
  if (Array.isArray(body)) return body as readonly T[];
  const page = body as { readonly items?: readonly T[] };
  return page.items ?? [];
}

export type OracleCloudMonitoringOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature; defaults to now. */
  readonly date?: Date;
};

/**
 * Monitoring alarms, Logging log groups and APM domains in one OCI
 * compartment (Capability `monitoring`).
 *
 * Credentials: `oracleOcid` (the tenancy, used as the compartment),
 * `oraclePrivateKey`, `oracleUserOcid`, `oracleFingerprint` and
 * `oracleRegion`; region falls back to `ORACLE_REGION`, the same environment
 * rule the Credential store applies to every field.
 * Endpoints, all signed with the OCI HTTP Signature (version 1, RSA-SHA256)
 * and paginated with the `opc-next-page` header:
 * - `GET /20180401/alarms?compartmentId=...&limit=100` against
 *   `https://telemetry.{region}.oraclecloud.com` - kind `alarm`;
 * - `GET /20200531/logGroups?compartmentId=...&limit=100` against
 *   `https://logging.{region}.oci.oraclecloud.com` - kind `log-group`;
 * - `GET /20200630/apmDomains?compartmentId=...&limit=100` against
 *   `https://apm-cp.{region}.oci.oraclecloud.com` - kind `apm-domain`;
 * - `GET /20210731/dashboardGroups?compartmentId=...&limit=100` and, for each
 *   group, `GET /20210731/dashboards?dashboardGroupId=...&limit=100` against
 *   `https://dashboard.{region}.oci.oraclecloud.com` - kinds
 *   `dashboard-group` and `dashboard`;
 * - cost lines, kind `cost`, from the Usage API (see `oracle-cloud-costs.ts`).
 * Headroom is `'unknown'`: none of the lists reports service-limit usage.
 * https://docs.oracle.com/iaas/api/#/en/monitoring/20180401/AlarmSummary/ListAlarms
 * https://docs.oracle.com/iaas/api/#/en/logging/20200531/LogGroupSummary/ListLogGroups
 * https://docs.oracle.com/iaas/api/#/en/apm-control-plane/20200630/ApmDomainSummary/ListApmDomains
 */
export class OracleCloudMonitoringAdapter implements CapabilityAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'monitoring' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;
  private readonly date?: Date;

  constructor({ credentials, fetch: fetchImpl, date }: OracleCloudMonitoringOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.date = date;
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const values = this.credentials.get(this.capability, account);
    const { oracleOcid, oraclePrivateKey } = requireCredentials(
      values,
      this.provider,
      this.capability,
      ['oracleOcid', 'oraclePrivateKey'],
    );
    const region = values.oracleRegion ?? process.env.ORACLE_REGION;
    if (region === undefined || region === '') {
      throw new Error(
        `${this.provider} is not configured for "${this.capability}": missing oracleRegion`,
      );
    }
    const credentials = {
      oracleOcid,
      oracleUserOcid: values.oracleUserOcid ?? process.env.ORACLE_USER_OCID,
      oracleFingerprint: values.oracleFingerprint ?? process.env.ORACLE_FINGERPRINT,
      oraclePrivateKey,
      oracleRegion: region,
    };

    const compartment = providerCompartment(values, oracleOcid, 'ORACLE_COMPARTMENT_OCID');
    const dashboardHost = `${OCI_DASHBOARD_HOST(region)}/${OCI_DASHBOARD_API_VERSION}`;
    const dashboardInventory = this.listPages<DashboardGroup>(
      `${dashboardHost}/dashboardGroups`,
      credentials,
      compartment,
      'Oracle Cloud dashboard group list',
    ).then(async (groups) => ({
      groups,
      dashboards: (
        await Promise.all(
          groups.map((group) =>
            this.listPages<Dashboard>(
              `${dashboardHost}/dashboards`,
              credentials,
              group.id,
              'Oracle Cloud dashboard list',
              'dashboardGroupId',
            ),
          ),
        )
      ).flat(),
    }));
    const [{ groups, dashboards }, alarms, logGroups, apmDomains, costs] = await Promise.all([
      dashboardInventory,
      this.listPages<AlarmSummary>(
        `${OCI_MONITORING_HOST(region)}/${OCI_MONITORING_API_VERSION}/alarms`,
        credentials,
        compartment,
        'Oracle Cloud alarm list',
      ),
      this.listPages<LogGroup>(
        `${OCI_LOGGING_HOST(region)}/${OCI_LOGGING_API_VERSION}/logGroups`,
        credentials,
        compartment,
        'Oracle Cloud log group list',
      ),
      this.listPages<ApmDomain>(
        `${OCI_APM_HOST(region)}/${OCI_APM_API_VERSION}/apmDomains`,
        credentials,
        compartment,
        'Oracle Cloud APM domain list',
      ),
      listOracleCloudCosts({
        fetch: this.fetchImpl,
        date: this.date,
        signed: credentials,
        tenancy: oracleOcid,
      }).catch(() => null),
    ]);

    const resources: InventoryResource[] = [
      ...alarms.map((alarm) => ({
        id: alarm.id,
        kind: 'alarm',
        name: alarm.displayName ?? alarm.id,
        ...inventoryMetadata({
          Severity: alarm.severity,
          Status: alarm.lifecycleState,
          Enabled: alarm.isEnabled,
          'Compartment ID': alarm.compartmentId,
        }),
      })),
      ...logGroups.map((group) => ({
        id: group.id,
        kind: 'log-group',
        name: group.displayName ?? group.id,
        ...inventoryMetadata({
          Status: group.lifecycleState,
          'Compartment ID': group.compartmentId,
        }),
      })),
      ...apmDomains.map((domain) => ({
        id: domain.id,
        kind: 'apm-domain',
        name: domain.displayName ?? domain.id,
        ...inventoryMetadata({
          Status: domain.lifecycleState,
          'Compartment ID': domain.compartmentId,
        }),
      })),
      ...groups.map((group) => ({
        id: group.id,
        kind: 'dashboard-group',
        name: group.displayName ?? group.id,
      })),
      ...dashboards.map((dashboard) => ({
        id: dashboard.id,
        kind: 'dashboard',
        name: dashboard.displayName ?? dashboard.id,
        ...inventoryMetadata({
          Status: dashboard.lifecycleState,
          'Compartment ID': dashboard.compartmentId,
          'Dashboard group ID': dashboard.dashboardGroupId,
        }),
      })),
      ...(costs ?? []),
    ];
    return {
      resources,
      headroom: 'unknown',
      ...(costs === null
        ? { warnings: ['OCI billing data is unavailable. Check usage report access or try again.'] }
        : {}),
    };
  }

  /** Every page of one OCI list endpoint, keyed by the tenancy as compartment. */
  private async listPages<T>(
    endpoint: string,
    credentials: Parameters<typeof ociGet>[2],
    compartment: string,
    operation: string,
    compartmentParam = 'compartmentId',
  ): Promise<readonly T[]> {
    const items: T[] = [];
    const seenPages = new Set<string>();
    let nextPage: string | undefined;
    do {
      const url = new URL(endpoint);
      url.searchParams.set(compartmentParam, compartment);
      url.searchParams.set('limit', String(LIMIT));
      if (nextPage !== undefined) url.searchParams.set('page', nextPage);

      const response = await ociGet(this.fetchImpl, url.toString(), credentials, this.date);
      items.push(...readItems<T>(await jsonResult<unknown>(response, operation)));

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);
    return items;
  }
}
