import { Injectable } from '@nestjs/common';
import type {
  Capability,
  InventoryMetadata,
  OracleCloudInventoryQuery,
  OracleCloudInventoryReport,
  OracleCloudInventoryResource,
} from '@ostia/contracts';
import { resolveOracleServiceScope, type OracleAccountDocument } from '../connection/account';
import { OracleCloudConnectionError } from '../connection/errors';
import {
  listOraclePages,
  oracleCloudJson,
  settleOracleReads,
  type OracleCloudFetch,
  type OracleCloudRequestInput,
  type OracleRead,
} from '../connection/http';
import { OCI_NOTIFICATION_HOST } from '../connection/discovery';
import { isOracleRegion, readOracleCompartmentScope } from '../connection/scope';

/** The Core Services host and API version. */
export const OCI_CORE_HOST = (region: string) => `https://iaas.${region}.oraclecloud.com`;
export const OCI_CORE_API_VERSION = '20160918';

export const OCI_OBJECT_STORAGE_HOST = (region: string) =>
  `https://objectstorage.${region}.oraclecloud.com`;
export const OCI_DATABASE_HOST = (region: string) => `https://database.${region}.oraclecloud.com`;
export const OCI_MYSQL_HOST = (region: string) => `https://mysql.${region}.ocp.oraclecloud.com`;
export const OCI_NOSQL_HOST = (region: string) => `https://nosql.${region}.oci.oraclecloud.com`;
export const OCI_MONITORING_HOST = (region: string) =>
  `https://telemetry.${region}.oraclecloud.com`;
export const OCI_LOGGING_HOST = (region: string) => `https://logging.${region}.oci.oraclecloud.com`;
export const OCI_APM_HOST = (region: string) => `https://apm-cp.${region}.oci.oraclecloud.com`;
export const OCI_DASHBOARD_HOST = (region: string) =>
  `https://dashboard.${region}.oci.oraclecloud.com`;
export const OCI_USAGE_HOST = (region: string) => `https://usageapi.${region}.oraclecloud.com`;
export const OCI_BASTION_HOST = (region: string) => `https://bastion.${region}.oraclecloud.com`;
export const OCI_NETWORK_LOAD_BALANCER_HOST = (region: string) =>
  `https://network-load-balancer-api.${region}.oci.oraclecloud.com`;

/** The page size the OCI lists request. */
const PAGE_SIZE = 100;

/** The cap on one client page of the merged inventory. */
const CLIENT_PAGE_SIZE = 100;

/** The Capabilities this module reads. */
export const ORACLE_INVENTORY_CAPABILITIES: readonly Capability[] = [
  'network',
  'database',
  'storage',
  'compute',
  'monitoring',
  'notifications',
];

export type OracleCloudInventoryOptions = {
  readonly fetch?: OracleCloudFetch;
  readonly date?: Date;
  readonly timeoutMs?: number;
  readonly now?: () => Date;
};

/** One OCI collection row, before it is mapped to a resource. */
type Row = Record<string, unknown>;

/**
 * Inventory across OCI services (Capabilities network, database, storage,
 * compute, monitoring and notifications).
 *
 * Every service read resolves its own signing principal and scope through the
 * connection layer, so one Account can use two principals with different
 * permissions (ADR 0018). Reads are independent: a 403 on one service keeps
 * the others' resources and is reported as a failure, never as an empty
 * success. Upstream lists follow `opc-next-page`; the merged answer is paged
 * to the client with an opaque `r:` cursor.
 */
@Injectable()
export class OracleCloudInventoryService {
  private readonly fetchImpl: OracleCloudFetch;
  private readonly date?: Date;
  private readonly timeoutMs: number;
  private readonly now: () => Date;

  constructor(options: OracleCloudInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.date = options.date;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.now = options.now ?? (() => new Date());
  }

  async inventory(
    document: OracleAccountDocument,
    query: OracleCloudInventoryQuery = {},
  ): Promise<OracleCloudInventoryReport> {
    const capability = query.capability;
    if (capability !== undefined && !ORACLE_INVENTORY_CAPABILITIES.includes(capability))
      throw new OracleCloudConnectionError(`Oracle Cloud does not serve "${capability}".`);
    // A requested region overrides every Service; otherwise each Service
    // keeps its own region (an override may differ from the Account default).
    const requestedRegion = query.region;
    if (requestedRegion !== undefined && !isOracleRegion(requestedRegion))
      throw new OracleCloudConnectionError('Enter a commercial OCI region.');
    const region =
      requestedRegion ??
      (capability === undefined
        ? document.signing.region
        : resolveOracleServiceScope(document, capability).region);
    const defaultScope =
      capability === undefined
        ? readOracleCompartmentScope(document.compartment, document.resourceTenancy)
        : (() => {
            const resolved = resolveOracleServiceScope(document, capability);
            return readOracleCompartmentScope(resolved.compartment, resolved.resourceTenancy);
          })();
    // A requested compartment overrides every Service; otherwise each Service
    // keeps its own compartment (an override may differ from the Account).
    const requestedCompartment = query.compartment;
    const compartment =
      requestedCompartment === undefined
        ? defaultScope
        : readOracleCompartmentScope(requestedCompartment, defaultScope.tenancy);
    const reads = (capability === undefined ? ORACLE_INVENTORY_CAPABILITIES : [capability]).flatMap(
      (item) =>
        this.readsFor(document, item, {
          ...(requestedRegion === undefined ? {} : { region: requestedRegion }),
          ...(requestedCompartment === undefined ? {} : { compartment: compartment.compartment }),
        }),
    );
    const partial = await settleOracleReads(reads);
    const page = clientPage(partial.items, query.page);
    return {
      account: document.account,
      region,
      compartment: compartment.compartment,
      rootCompartment: compartment.root,
      partial: partial.failures.length > 0,
      resources: page.resources,
      warnings: partial.warnings,
      failures: partial.failures,
      ...(page.next === undefined ? {} : { next: page.next }),
    };
  }

  /** Every independent read one Capability performs under one request scope. */
  private readsFor(
    document: OracleAccountDocument,
    capability: Capability,
    request: { region?: string; compartment?: string },
  ): OracleRead<OracleCloudInventoryResource>[] {
    const resolved = resolveOracleServiceScope(document, capability);
    // The Service connection's own region applies unless the request names one.
    const serviceRegion = request.region ?? resolved.region;
    const credentials = {
      oracleOcid: resolved.signing.tenancy,
      oracleUserOcid: resolved.signing.user,
      oracleFingerprint: resolved.signing.fingerprint,
      oraclePrivateKey: resolved.signing.privateKey,
      oracleRegion: serviceRegion,
    };
    const service = capability;
    const common = {
      fetchImpl: this.fetchImpl,
      credentials,
      service,
      ...(this.date === undefined ? {} : { date: this.date }),
      timeoutMs: this.timeoutMs,
    };
    const region = serviceRegion;
    const compartment = request.compartment ?? resolved.compartment;
    const list = async (
      label: string,
      url: string,
      map: (item: Row) => OracleCloudInventoryResource | undefined,
      options: { limit?: number; service?: string } = {},
    ): Promise<readonly OracleCloudInventoryResource[]> => {
      const { items } = await listOraclePages<Row>({
        ...common,
        service: options.service ?? service,
        operation: `Oracle Cloud ${label}`,
        url,
        query: { compartmentId: compartment },
        limit: { param: 'limit', value: options.limit ?? PAGE_SIZE },
      });
      return items.flatMap((item) => {
        const mapped = map(item);
        return mapped === undefined ? [] : [mapped];
      });
    };
    const core = `${OCI_CORE_HOST(region)}/${OCI_CORE_API_VERSION}`;

    switch (capability) {
      case 'network':
        return [
          {
            service,
            label: 'VCNs',
            read: () =>
              list('VCN list', `${core}/vcns`, (item) =>
                resource(idOf(item), 'vcn', item, 'displayName', {
                  Status: item.lifecycleState,
                  'CIDR blocks': item.cidrBlocks,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'load balancers',
            read: () =>
              list(
                'Load Balancer list',
                `${OCI_CORE_HOST(region)}/20170115/loadBalancers`,
                (item) =>
                  resource(idOf(item), 'load-balancer', item, 'displayName', {
                    Status: item.lifecycleState,
                    'Compartment ID': item.compartmentId,
                  }),
              ),
          },
          {
            service,
            label: 'network load balancers',
            read: () =>
              list(
                'Network Load Balancer list',
                `${OCI_NETWORK_LOAD_BALANCER_HOST(region)}/20200501/networkLoadBalancers`,
                (item) =>
                  resource(idOf(item), 'network-load-balancer', item, 'displayName', {
                    Status: item.lifecycleState,
                    'Compartment ID': item.compartmentId,
                  }),
              ),
          },
          {
            service,
            label: 'IPSec connections',
            read: () =>
              list('IPSec connection list', `${core}/ipsecConnections`, (item) =>
                resource(idOf(item), 'ipsec-connection', item, 'displayName', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'bastions',
            read: () =>
              list('Bastion list', `${OCI_BASTION_HOST(region)}/20210331/bastions`, (item) =>
                resource(idOf(item), 'bastion', item, 'name', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
        ];
      case 'database':
        return [
          {
            service,
            label: 'Autonomous Databases',
            read: () =>
              list(
                'Autonomous Database list',
                `${OCI_DATABASE_HOST(region)}/20160918/autonomousDatabases`,
                (item) =>
                  resource(idOf(item), 'autonomous-database', item, 'displayName', {
                    'DB name': item.dbName,
                    Status: item.lifecycleState,
                    'Compartment ID': item.compartmentId,
                  }),
              ),
          },
          {
            service,
            label: 'MySQL DB systems',
            read: () =>
              list('MySQL DB system list', `${OCI_MYSQL_HOST(region)}/20190415/dbSystems`, (item) =>
                resource(idOf(item), 'mysql-db-system', item, 'displayName', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'NoSQL tables',
            read: () =>
              list('NoSQL table list', `${OCI_NOSQL_HOST(region)}/20190828/tables`, (item) =>
                resource(idOf(item), 'nosql-table', item, 'name', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
        ];
      case 'storage':
        return [
          {
            service,
            label: 'Object Storage buckets',
            read: async () => {
              const url = new URL(`${OCI_OBJECT_STORAGE_HOST(region)}/n`);
              const { value } = await oracleCloudJson<unknown>({
                ...common,
                operation: 'Oracle Cloud Object Storage namespace',
                service: 'object-storage',
                url,
              });
              if (typeof value !== 'string' || value === '')
                throw new Error('Oracle Cloud returned no Object Storage namespace');
              return await list(
                'bucket list',
                `${OCI_OBJECT_STORAGE_HOST(region)}/n/${encodeURIComponent(value)}/b`,
                (item) =>
                  resource(
                    typeof item.name === 'string' ? item.name : '',
                    'object-storage-bucket',
                    item,
                    'name',
                    {
                      Namespace: item.namespace,
                      'Compartment ID': item.compartmentId,
                      ETag: item.etag,
                      Created: item.timeCreated,
                    },
                  ),
                { limit: 1000, service: 'object-storage' },
              );
            },
          },
          ...(
            [
              ['volumes', 'volume', 'block volumes'],
              ['bootVolumes', 'boot-volume', 'boot volumes'],
              ['volumeBackups', 'volume-backup', 'block volume backups'],
              ['bootVolumeBackups', 'boot-volume-backup', 'boot volume backups'],
            ] as const
          ).map(([path, kind, label]) => ({
            service,
            label,
            read: () =>
              list(`${label} list`, `${core}/${path}`, (item) =>
                resource(idOf(item), kind, item, 'displayName', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                  'Availability domain': item.availabilityDomain,
                  'Size (GB)': item.sizeInGBs,
                }),
              ),
          })),
        ];
      case 'compute':
        return [
          {
            service,
            label: 'compute instances',
            read: () =>
              list('instance list', `${core}/instances`, (item) =>
                resource(idOf(item), 'compute-instance', item, 'displayName', {
                  Status: item.lifecycleState,
                  Shape: item.shape,
                  'Compartment ID': item.compartmentId,
                  'Availability domain': item.availabilityDomain,
                  'Fault domain': item.faultDomain,
                  Created: item.timeCreated,
                }),
              ),
          },
        ];
      case 'monitoring':
        return [
          {
            service,
            label: 'alarms',
            read: () =>
              list('alarm list', `${OCI_MONITORING_HOST(region)}/20180401/alarms`, (item) =>
                resource(idOf(item), 'alarm', item, 'displayName', {
                  Status: item.lifecycleState,
                  Severity: item.severity,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'log groups',
            read: () =>
              list('log group list', `${OCI_LOGGING_HOST(region)}/20200531/logGroups`, (item) =>
                resource(idOf(item), 'log-group', item, 'displayName', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'APM domains',
            read: () =>
              list('APM domain list', `${OCI_APM_HOST(region)}/20200630/apmDomains`, (item) =>
                resource(idOf(item), 'apm-domain', item, 'displayName', {
                  Status: item.lifecycleState,
                  'Compartment ID': item.compartmentId,
                }),
              ),
          },
          {
            service,
            label: 'dashboard groups',
            read: async () => {
              const groups = await list(
                'dashboard group list',
                `${OCI_DASHBOARD_HOST(region)}/20210731/dashboardGroups`,
                (item) =>
                  resource(idOf(item), 'dashboard-group', item, 'displayName', {
                    Status: item.lifecycleState,
                    'Compartment ID': item.compartmentId,
                  }),
              );
              const dashboards: OracleCloudInventoryResource[] = [];
              for (const group of groups) {
                try {
                  const { items } = await listOraclePages<Row>({
                    ...common,
                    operation: 'Oracle Cloud dashboard list',
                    url: `${OCI_DASHBOARD_HOST(region)}/20210731/dashboards`,
                    query: { dashboardGroupId: group.id },
                    limit: { param: 'limit', value: PAGE_SIZE },
                  });
                  dashboards.push(
                    ...items.flatMap((item) => {
                      const mapped = resource(idOf(item), 'dashboard', item, 'displayName', {
                        'Dashboard group': group.name,
                        'Compartment ID': item.compartmentId,
                      });
                      return mapped === undefined ? [] : [mapped];
                    }),
                  );
                } catch {
                  // A group whose dashboards cannot be read keeps its own row;
                  // no dashboard is invented for it.
                }
              }
              return [...groups, ...dashboards];
            },
          },
          {
            service,
            label: 'billing costs',
            read: () => this.costs(common, resolved.resourceTenancy),
          },
        ];
      case 'notifications':
        return [
          {
            service,
            label: 'Notifications topics',
            read: () =>
              list(
                'Notifications topic list',
                `${OCI_NOTIFICATION_HOST(region)}/20181201/topics`,
                (item) => {
                  const topicId = item.topicId;
                  if (typeof topicId !== 'string' || topicId === '') return undefined;
                  return resource(topicId, 'notification-topic', item, 'name', {
                    Status: item.lifecycleState,
                    'Compartment ID': item.compartmentId,
                  });
                },
              ),
          },
        ];
      default:
        return [];
    }
  }

  /**
   * Billing cost lines for the resource tenancy over the last 30 days.
   *
   * DAILY accepts day precision only and the end is exclusive, as the Usage
   * API documents.
   */
  private async costs(
    common: Omit<OracleCloudRequestInput, 'url' | 'operation' | 'method' | 'body'>,
    tenancy: string,
  ): Promise<readonly OracleCloudInventoryResource[]> {
    const now = this.now();
    const end = new Date(now);
    end.setUTCHours(0, 0, 0, 0);
    const started = new Date(end.getTime() - 30 * 86_400_000);
    const body = JSON.stringify({
      tenantId: tenancy,
      timeUsageStarted: started.toISOString(),
      timeUsageEnded: end.toISOString(),
      granularity: 'DAILY',
      queryType: 'COST',
      groupBy: ['service', 'skuName', 'currency'],
    });
    const region = common.credentials.oracleRegion!;
    const resources = new Map<string, OracleCloudInventoryResource>();
    const seen = new Set<string>();
    let next: string | undefined;
    do {
      const url = new URL(`${OCI_USAGE_HOST(region)}/20200107/usage`);
      if (next !== undefined) url.searchParams.set('page', next);
      const { value, response } = await oracleCloudJson<{ items?: readonly Row[] }>({
        ...common,
        operation: 'Oracle Cloud usage summary',
        service: 'monitoring',
        url,
        method: 'POST',
        body,
      });
      for (const item of value.items ?? []) {
        const serviceName = typeof item.service === 'string' ? item.service : 'unknown-service';
        const sku = typeof item.skuName === 'string' ? item.skuName : 'unknown-sku';
        const amount = item.computedAmount ?? 'unknown amount';
        const currency = typeof item.currency === 'string' ? item.currency : '';
        const day =
          typeof item.timeUsageStarted === 'string' ? item.timeUsageStarted.slice(0, 10) : '';
        const costId = `${serviceName}:${sku}:${day}:${currency}:${String(amount)}`;
        resources.set(costId, {
          id: costId,
          service: 'monitoring',
          kind: 'cost',
          name: `${serviceName} ${sku} ${day} ${String(amount)} ${currency}`.trim(),
        });
      }
      const token = response.headers.get('opc-next-page') ?? undefined;
      if (token !== undefined && seen.has(token)) break;
      if (token !== undefined) seen.add(token);
      next = token;
    } while (next !== undefined);
    return [...resources.values()];
  }
}

function idOf(item: Row): string {
  return typeof item.id === 'string' ? item.id : '';
}

function resource(
  id: string,
  kind: string,
  item: Row,
  nameField: string,
  metadata: Record<string, unknown>,
): OracleCloudInventoryResource | undefined {
  if (id === '') return undefined;
  const name = item[nameField];
  return {
    id,
    kind,
    ...(typeof name === 'string' && name !== '' ? { name } : {}),
    service: serviceOf(kind),
    ...metadataOf(metadata),
  };
}

/** The Capability a resource kind belongs to; it groups the inventory rows. */
function serviceOf(kind: string): Capability {
  if (
    ['vcn', 'load-balancer', 'network-load-balancer', 'ipsec-connection', 'bastion'].includes(kind)
  )
    return 'network';
  if (['autonomous-database', 'mysql-db-system', 'nosql-table'].includes(kind)) return 'database';
  if (kind.startsWith('object-storage') || kind.includes('volume')) return 'storage';
  if (kind === 'compute-instance') return 'compute';
  if (kind === 'notification-topic') return 'notifications';
  return 'monitoring';
}

function metadataOf(entries: Record<string, unknown>): {
  metadata?: Readonly<Record<string, InventoryMetadata>>;
} {
  const metadata: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      metadata[key] = value;
    else if (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
      metadata[key] = value as string[];
  }
  return Object.keys(metadata).length === 0 ? {} : { metadata };
}

/** Slice the merged resources with the opaque client cursor. */
function clientPage(
  resources: readonly OracleCloudInventoryResource[],
  cursor?: string,
): { resources: readonly OracleCloudInventoryResource[]; next?: string } {
  let offset = 0;
  if (cursor !== undefined) {
    const match = /^r:(\d+)$/u.exec(cursor);
    if (!match) throw new OracleCloudConnectionError('Invalid inventory cursor.');
    offset = Number(match[1]);
  }
  const slice = resources.slice(offset, offset + CLIENT_PAGE_SIZE);
  const next =
    offset + CLIENT_PAGE_SIZE < resources.length ? `r:${offset + CLIENT_PAGE_SIZE}` : undefined;
  return { resources: slice, ...(next === undefined ? {} : { next }) };
}
