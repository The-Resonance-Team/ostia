import { createHash } from 'node:crypto';
import { json } from '../fake-server';

/** The tenancy OCID of the first Account the fake knows. */
export const DEFAULT_TENANCY = 'ocid1.tenancy.oc1..control-default';
/** The tenancy OCID of the second Account the fake knows. */
export const WORK_TENANCY = 'ocid1.tenancy.oc1..control-work';
/** The ONS topic of the first Account. */
export const DEFAULT_ONS_TOPIC = 'ocid1.onstopic.oc1.iad.default';
/** The ONS topic of the second Account. */
export const WORK_ONS_TOPIC = 'ocid1.onstopic.oc1.iad.work';

/**
 * The most items one list page holds.
 *
 * The real APIs cap pages much higher (100 for most lists, 1000 for buckets),
 * but a small cap lets a handful of seeded resources exercise the adapters'
 * opc-next-page loop.
 */
const MAX_PAGE_SIZE = 2;

/** One Object Storage bucket as `GET /n/{namespace}/b` returns it. */
type Bucket = {
  name: string;
  namespace: string;
  compartmentId: string;
  etag: string;
  timeCreated: string;
};

/** One Core instance as `GET /20160918/instances` returns it. */
type Instance = {
  id: string;
  displayName: string;
  lifecycleState: string;
  shape: string;
  compartmentId: string;
};

/** One VCN as `GET /20160918/vcns` returns it. */
type Vcn = {
  id: string;
  displayName: string;
  lifecycleState: string;
  cidrBlocks: string[];
  compartmentId: string;
};

/** One volume backup as `GET /20160918/volumeBackups` returns it. */
type VolumeBackup = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One Load Balancer as `GET /20170115/loadBalancers` returns it. */
type LoadBalancer = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One Network Load Balancer as the `{ items }` collection returns it. */
type NetworkLoadBalancer = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One IPSec connection as `GET /20160918/ipsecConnections` returns it. */
type IpsecConnection = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One Bastion as the `{ items }` collection returns it. */
type Bastion = {
  id: string;
  name: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One Autonomous Database as `GET /20160918/autonomousDatabases` returns it. */
type AutonomousDatabase = {
  id: string;
  displayName: string;
  dbName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One MySQL DB system as `GET /20190415/dbSystems` returns it. */
type DbSystem = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One NoSQL table as `GET /20190828/tables` returns it. */
type NosqlTable = {
  id: string;
  name: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One NoSQL work request as `GET /20190828/workRequests/{id}` returns it. */
type WorkRequest = {
  id: string;
  operationType: string;
  status: string;
  percentComplete: number;
  resources: { entityType: string; actionType: string; identifier: string }[];
};

/** One log group as `GET /20200531/logGroups` returns it. */
type LogGroup = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One dashboard group as `GET /20210731/dashboardGroups` returns it. */
type DashboardGroup = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One dashboard as `GET /20210731/dashboards` returns it. */
type Dashboard = {
  id: string;
  displayName: string;
  lifecycleState: string;
  dashboardGroupId: string;
  compartmentId: string;
};

/** One APM domain as `GET /20200630/apmDomains` returns it. */
type ApmDomain = {
  id: string;
  displayName: string;
  lifecycleState: string;
  compartmentId: string;
};

/** One alarm as `GET /20180401/alarms` returns it. */
type Alarm = {
  id: string;
  displayName: string;
  severity: string;
  lifecycleState: string;
  isEnabled: boolean;
  compartmentId: string;
};

/** One message published to an ONS topic. */
export type PublishedMessage = {
  readonly topicId: string;
  readonly messageId: string;
  readonly title?: string;
  readonly body: string;
};

/** One tenancy's resources: the isolation boundary of the fake. */
type TenancyState = {
  /** The tenancy's Object Storage namespace, as `GET /n` returns it. */
  namespace: string;
  buckets: Bucket[];
  instances: Instance[];
  vcns: Vcn[];
  loadBalancers: LoadBalancer[];
  networkLoadBalancers: NetworkLoadBalancer[];
  volumeBackups: VolumeBackup[];
  bootVolumeBackups: VolumeBackup[];
  ipsecConnections: IpsecConnection[];
  bastions: Bastion[];
  autonomousDatabases: AutonomousDatabase[];
  mysqlDbSystems: DbSystem[];
  nosqlTables: NosqlTable[];
  logGroups: LogGroup[];
  apmDomains: ApmDomain[];
  dashboardGroups: DashboardGroup[];
  dashboards: Dashboard[];
  alarms: Alarm[];
  workRequests: Map<string, WorkRequest>;
  topics: Map<string, { id: string; messages: PublishedMessage[] }>;
};

/** The OCI hosts the adapters build, one per service. */
const HOSTS = {
  objectStorage: /^objectstorage\.[a-z0-9-]+\.oraclecloud\.com$/u,
  core: /^iaas\.[a-z0-9-]+\.oraclecloud\.com$/u,
  networkLoadBalancer: /^network-load-balancer-api\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  bastion: /^bastion\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  database: /^database\.[a-z0-9-]+\.oraclecloud\.com$/u,
  mysql: /^mysql\.[a-z0-9-]+\.ocp\.oraclecloud\.com$/u,
  nosql: /^nosql\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  monitoring: /^telemetry\.[a-z0-9-]+\.oraclecloud\.com$/u,
  logging: /^logging\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  apm: /^apm-cp\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  dashboard: /^dashboard\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  usage: /^usageapi\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
  notifications: /^notification\.[a-z0-9-]+\.oci\.oraclecloud\.com$/u,
} as const;

/**
 * Two cost lines the Usage API reports for one tenancy, split over two pages.
 *
 * The sku carries the tenancy label so an isolation check can tell the two
 * accounts' cost inventories apart, like every other seeded resource.
 */
function costLines(tenancyId: string) {
  const label = tenancyId.split('..')[1] ?? 'tenancy';
  return [
    {
      service: 'Monitoring',
      skuName: `Metrics Ingest ${label}`,
      computedAmount: 0.42,
      currency: 'USD',
      timeUsageStarted: '2026-12-01T00:00:00Z',
    },
    {
      service: 'Object Storage',
      skuName: `Standard Storage ${label}`,
      computedAmount: 1.17,
      currency: 'USD',
      timeUsageStarted: '2026-12-01T00:00:00Z',
    },
  ];
}

/** The fake handler plus the state a contract test may inspect. */
export type OracleCloudFake = {
  (request: Request, url: URL): Promise<Response>;
  /** The messages published to one tenancy's ONS topics, oldest first. */
  published(tenancyId: string): readonly PublishedMessage[];
};

/**
 * A stateful stand-in for the OCI endpoints the adapters call, across every
 * service they use: Object Storage (namespace, buckets), Core (instances,
 * VCNs), Database (Autonomous Databases), MySQL (DB systems), Monitoring
 * (alarms) and Notifications (ONS topic messages).
 *
 * Like the real API it requires an OCI HTTP Signature on every request (401
 * when it is missing or malformed), scopes every resource by the tenancy named
 * in the signature's keyId, and paginates lists with the `opc-next-page`
 * header. The signature's cryptography is not re-checked here - the unit specs
 * verify it with the public key - but its shape and the request headers it
 * covers are.
 */
export function fakeOracleCloud(): OracleCloudFake {
  const tenancies = seed();

  const handler = async (request: Request, url: URL): Promise<Response> => {
    const authorization = parseAuthorization(request);
    if (authorization === undefined) return notAuthenticated();
    const tenancyId = authorization.keyId.split('/')[0] ?? '';
    const state = tenancies.get(tenancyId);
    if (state === undefined) return notAuthenticated();

    const host = request.headers.get('host');
    const { method } = request;
    const { pathname } = url;

    // Object Storage: the tenancy's namespace, then its buckets by namespace.
    if (method === 'GET' && pathname === '/n') {
      const wrongHost = requireHost(host, HOSTS.objectStorage, url);
      if (wrongHost) return wrongHost;
      return json(state.namespace);
    }
    const bucketList = method === 'GET' ? /^\/n\/([^/]+)\/b$/u.exec(pathname) : null;
    if (bucketList) {
      const wrongHost = requireHost(host, HOSTS.objectStorage, url);
      if (wrongHost) return wrongHost;
      if (decodeURIComponent(bucketList[1]!) !== state.namespace) {
        return json({ code: 'NamespaceNotFound', message: 'The namespace was not found' }, 404);
      }
      return list(url, state.buckets, tenancyId);
    }

    // Core Services: instances and VCNs.
    if (method === 'GET' && pathname === '/20160918/instances') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.instances, tenancyId);
    }
    if (method === 'GET' && pathname === '/20160918/vcns') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.vcns, tenancyId);
    }
    if (method === 'GET' && pathname === '/20160918/ipsecConnections') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.ipsecConnections, tenancyId);
    }
    if (method === 'GET' && pathname === '/20210331/bastions') {
      const wrongHost = requireHost(host, HOSTS.bastion, url);
      if (wrongHost) return wrongHost;
      return list(url, state.bastions, tenancyId, (slice) => ({ items: slice }));
    }
    if (method === 'GET' && ['/20160918/volumes', '/20160918/bootVolumes'].includes(pathname)) {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, [], tenancyId);
    }
    if (method === 'GET' && pathname === '/20160918/volumeBackups') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.volumeBackups, tenancyId);
    }
    if (method === 'GET' && pathname === '/20160918/bootVolumeBackups') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.bootVolumeBackups, tenancyId);
    }
    // The Load Balancer control plane shares the Core host...
    if (method === 'GET' && pathname === '/20170115/loadBalancers') {
      const wrongHost = requireHost(host, HOSTS.core, url);
      if (wrongHost) return wrongHost;
      return list(url, state.loadBalancers, tenancyId);
    }
    // ...while the Network Load Balancer has its own host and an items collection.
    if (method === 'GET' && pathname === '/20200501/networkLoadBalancers') {
      const wrongHost = requireHost(host, HOSTS.networkLoadBalancer, url);
      if (wrongHost) return wrongHost;
      return list(url, state.networkLoadBalancers, tenancyId, (slice) => ({ items: slice }));
    }

    // Database: Autonomous Databases on the database host...
    if (method === 'GET' && pathname === '/20160918/autonomousDatabases') {
      const wrongHost = requireHost(host, HOSTS.database, url);
      if (wrongHost) return wrongHost;
      return list(url, state.autonomousDatabases, tenancyId);
    }
    // ...and MySQL DB systems on the MySQL host (a different domain).
    if (method === 'GET' && pathname === '/20190415/dbSystems') {
      const wrongHost = requireHost(host, HOSTS.mysql, url);
      if (wrongHost) return wrongHost;
      return list(url, state.mysqlDbSystems, tenancyId);
    }
    // ...and NoSQL tables, whose list wraps its items in an object.
    if (method === 'GET' && pathname === '/20190828/tables') {
      const wrongHost = requireHost(host, HOSTS.nosql, url);
      if (wrongHost) return wrongHost;
      return list(url, state.nosqlTables, tenancyId, (slice) => ({ items: slice }));
    }
    // A NoSQL create signs the body digest and answers a work request.
    if (method === 'POST' && pathname === '/20190828/tables') {
      const wrongHost = requireHost(host, HOSTS.nosql, url);
      if (wrongHost) return wrongHost;
      if (!authorization.headers.includes('x-content-sha256')) return notAuthenticated();
      const body = await request.text();
      const digest = request.headers.get('x-content-sha256');
      if (digest !== createHash('sha256').update(body).digest('base64')) {
        return json(
          {
            code: 'InvalidParameter',
            message: 'The value of the x-content-sha256 header is invalid.',
          },
          400,
        );
      }
      const details = parseBody(body);
      const name = typeof details.name === 'string' ? details.name : undefined;
      const compartmentId =
        typeof details.compartmentId === 'string' ? details.compartmentId : undefined;
      const ddlStatement =
        typeof details.ddlStatement === 'string' ? details.ddlStatement : undefined;
      if (name === undefined || compartmentId === undefined || ddlStatement === undefined) {
        return json(
          {
            code: 'MissingParameter',
            message: 'name, compartmentId and ddlStatement are required.',
          },
          400,
        );
      }
      if (compartmentId !== tenancyId) return notFound();
      if (state.nosqlTables.some((table) => table.name === name)) {
        return json({ code: 'TableAlreadyExists', message: `Table ${name} already exists.` }, 409);
      }
      const id = `ocid1.nosqltable.oc1.iad.${name}`;
      state.nosqlTables.push({ id, name, lifecycleState: 'ACTIVE', compartmentId });
      return workRequestResponse(state, 'CREATE_TABLE', 'CREATED', id);
    }
    // A NoSQL destroy names exactly one table and answers a work request too.
    const tablePath = method === 'DELETE' ? /^\/20190828\/tables\/([^/]+)$/u.exec(pathname) : null;
    if (tablePath) {
      const wrongHost = requireHost(host, HOSTS.nosql, url);
      if (wrongHost) return wrongHost;
      const compartmentId = url.searchParams.get('compartmentId');
      if (compartmentId === null) {
        return json(
          {
            code: 'MissingParameter',
            message: 'The required parameter compartmentId is missing.',
          },
          400,
        );
      }
      const name = decodeURIComponent(tablePath[1]!);
      const index = state.nosqlTables.findIndex(
        (table) => table.name === name && table.compartmentId === compartmentId,
      );
      if (index < 0) return notFound();
      const [table] = state.nosqlTables.splice(index, 1);
      return workRequestResponse(state, 'DELETE_TABLE', 'DELETED', table!.id);
    }
    // The work request a create or delete answered, and its error list.
    const workRequestPath =
      method === 'GET' ? /^\/20190828\/workRequests\/([^/]+)$/u.exec(pathname) : null;
    if (workRequestPath) {
      const wrongHost = requireHost(host, HOSTS.nosql, url);
      if (wrongHost) return wrongHost;
      const found = state.workRequests.get(decodeURIComponent(workRequestPath[1]!));
      if (found === undefined) return notFound();
      return json(found);
    }
    const workRequestErrors =
      method === 'GET' ? /^\/20190828\/workRequests\/([^/]+)\/errors$/u.exec(pathname) : null;
    if (workRequestErrors) {
      const wrongHost = requireHost(host, HOSTS.nosql, url);
      if (wrongHost) return wrongHost;
      if (!state.workRequests.has(decodeURIComponent(workRequestErrors[1]!))) return notFound();
      return json({ items: [] });
    }

    // Monitoring: alarms on the telemetry host.
    if (method === 'GET' && pathname === '/20180401/alarms') {
      const wrongHost = requireHost(host, HOSTS.monitoring, url);
      if (wrongHost) return wrongHost;
      return list(url, state.alarms, tenancyId);
    }
    // ...log groups on the logging host...
    if (method === 'GET' && pathname === '/20200531/logGroups') {
      const wrongHost = requireHost(host, HOSTS.logging, url);
      if (wrongHost) return wrongHost;
      return list(url, state.logGroups, tenancyId, (slice) => ({ items: slice }));
    }
    // ...and APM domains on the APM control-plane host.
    if (method === 'GET' && pathname === '/20200630/apmDomains') {
      const wrongHost = requireHost(host, HOSTS.apm, url);
      if (wrongHost) return wrongHost;
      return list(url, state.apmDomains, tenancyId, (slice) => ({ items: slice }));
    }
    // Dashboard groups and their dashboards on the dashboard-service host.
    if (method === 'GET' && pathname === '/20210731/dashboardGroups') {
      const wrongHost = requireHost(host, HOSTS.dashboard, url);
      if (wrongHost) return wrongHost;
      return list(url, state.dashboardGroups, tenancyId, (slice) => ({ items: slice }));
    }
    if (method === 'GET' && pathname === '/20210731/dashboards') {
      const wrongHost = requireHost(host, HOSTS.dashboard, url);
      if (wrongHost) return wrongHost;
      const groupId = url.searchParams.get('dashboardGroupId');
      return page(
        url,
        state.dashboards.filter((d) => d.dashboardGroupId === groupId),
        (slice) => ({
          items: slice,
        }),
      );
    }

    // Usage: the cost report the monitoring inventory folds in. Two pages,
    // so the adapter's opc-next-page loop runs against the fake too.
    if (method === 'POST' && pathname === '/20200107/usage') {
      const wrongHost = requireHost(host, HOSTS.usage, url);
      if (wrongHost) return wrongHost;
      const body = (await request.json()) as { tenantId?: string };
      if (body.tenantId !== tenancyId) return json({ items: [] });
      const lines = costLines(tenancyId);
      return url.searchParams.get('page') === null
        ? Response.json(
            { items: lines.slice(0, 1) },
            { headers: { 'opc-next-page': 'cost-page-2' } },
          )
        : json({ items: lines.slice(1) });
    }

    // Notifications: publish one message to a topic of this tenancy.
    const publish =
      method === 'POST' ? /^\/20181201\/topics\/([^/]+)\/messages$/u.exec(pathname) : null;
    if (publish) {
      const wrongHost = requireHost(host, HOSTS.notifications, url);
      if (wrongHost) return wrongHost;
      // The ONS adapter signs a digest of the body; a request without one is
      // not the OCI scheme.
      if (!authorization.headers.includes('x-content-sha256')) return notAuthenticated();
      const topicId = decodeURIComponent(publish[1]!);
      const topic = state.topics.get(topicId);
      if (topic === undefined) return notFound();
      const body = await request.text();
      const digest = request.headers.get('x-content-sha256');
      if (digest !== createHash('sha256').update(body).digest('base64')) {
        return json(
          {
            code: 'InvalidParameter',
            message: 'The value of the x-content-sha256 header is invalid.',
          },
          400,
        );
      }
      const message = parseMessage(body);
      if (message === undefined) {
        return json({ code: 'InvalidParameter', message: 'The message body is invalid.' }, 400);
      }
      const messageId = `ons-${tenancyId.split('..')[1] ?? 'tenancy'}-${topic.messages.length + 1}`;
      topic.messages.push({ topicId, messageId, ...message });
      return json({ messageId });
    }

    return notFound();
  };

  return Object.assign(handler, {
    published: (tenancyId: string): readonly PublishedMessage[] => {
      const state = tenancies.get(tenancyId);
      if (state === undefined) return [];
      return [...state.topics.values()].flatMap((topic) => topic.messages);
    },
  });
}

/** The OCI signature fields of one request, or undefined when the scheme is not OCI's. */
function parseAuthorization(
  request: Request,
): { keyId: string; headers: string[]; signature: string } | undefined {
  const header = request.headers.get('authorization');
  if (header === null || !header.startsWith('Signature ')) return undefined;
  const field = (name: string): string | undefined =>
    new RegExp(`${name}="([^"]+)"`, 'u').exec(header)?.[1];
  const keyId = field('keyId');
  const signedHeaders = field('headers');
  const signature = field('signature');
  if (field('version') !== '1' || field('algorithm') !== 'rsa-sha256') return undefined;
  if (keyId === undefined || signedHeaders === undefined || signature === undefined) {
    return undefined;
  }
  const headers = signedHeaders.split(' ');
  if (!headers.includes('(request-target)')) return undefined;
  if (!headers.includes('host') || !headers.includes('date')) return undefined;
  if (Buffer.from(signature, 'base64').length === 0) return undefined;
  // (request-target) is signed but never sent; every other signed header must be.
  for (const name of headers) {
    if (name === '(request-target)') continue;
    if (request.headers.get(name) === null) return undefined;
  }
  return { keyId, headers, signature };
}

/** The host must be the real OCI host of the service the path belongs to. */
function requireHost(host: string | null, pattern: RegExp, url: URL): Response | undefined {
  if (host !== null && pattern.test(host)) return undefined;
  return json({ code: 'InvalidParameter', message: `Unexpected host for ${url.pathname}` }, 400);
}

/** One OCI list answer: compartment-scoped items, paginated with opc-next-page. */
function list<T extends { compartmentId: string }>(
  url: URL,
  items: readonly T[],
  tenancyId: string,
  wrap?: (slice: readonly T[]) => unknown,
): Response {
  const compartmentId = url.searchParams.get('compartmentId');
  if (compartmentId === null) {
    return json(
      { code: 'MissingParameter', message: 'The required parameter compartmentId is missing.' },
      400,
    );
  }
  return page(url, compartmentId === tenancyId ? items : [], wrap);
}

/** One page of a list, with `opc-next-page` while more items remain. */
function page<T>(
  url: URL,
  items: readonly T[],
  wrap: (slice: readonly T[]) => unknown = (slice) => slice,
): Response {
  const requested = Number(url.searchParams.get('limit') ?? MAX_PAGE_SIZE);
  const size =
    Number.isFinite(requested) && requested > 0
      ? Math.min(MAX_PAGE_SIZE, requested)
      : MAX_PAGE_SIZE;
  const token = url.searchParams.get('page');
  const offset = token === null ? 0 : pageOffset(token);
  if (offset === undefined) {
    return json({ code: 'InvalidParameter', message: `The page "${token}" is invalid.` }, 400);
  }
  const slice = items.slice(offset, offset + size);
  const next = offset + slice.length;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (next < items.length) headers['opc-next-page'] = `next-${next}`;
  return new Response(JSON.stringify(wrap(slice)), { status: 200, headers });
}

/** The offset a page token stands for; tokens are opaque to the adapter. */
function pageOffset(token: string): number | undefined {
  const match = /^next-(\d+)$/u.exec(token);
  return match ? Number(match[1]) : undefined;
}

/** Parse a JSON request body, or an empty record when it is malformed. */
function parseBody(body: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Answer 202 with a fresh SUCCEEDED work request for one NoSQL table action. */
function workRequestResponse(
  state: TenancyState,
  operationType: string,
  actionType: string,
  identifier: string,
): Response {
  const id = `wr-${state.workRequests.size + 1}`;
  state.workRequests.set(id, {
    id,
    operationType,
    status: 'SUCCEEDED',
    percentComplete: 100,
    resources: [{ entityType: 'TABLE', actionType, identifier }],
  });
  return new Response(null, {
    status: 202,
    headers: { 'opc-work-request-id': id, 'content-type': 'application/json' },
  });
}

/** The title and body of one published message, or undefined when malformed. */
function parseMessage(body: string): { title?: string; body: string } | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const { title, body: message } = parsed as { title?: unknown; body?: unknown };
    if (typeof message !== 'string') return undefined;
    return typeof title === 'string' ? { title, body: message } : { body: message };
  } catch {
    return undefined;
  }
}

function notAuthenticated(): Response {
  return json(
    {
      code: 'NotAuthenticated',
      message:
        'The required information to complete authentication was not provided or was incorrect.',
    },
    401,
  );
}

function notFound(): Response {
  return json(
    {
      code: 'NotAuthorizedOrNotFound',
      message: 'Authorization failed or requested resource not found',
    },
    404,
  );
}

/** The two tenancies, each seeded with its own resources. */
function seed(): Map<string, TenancyState> {
  const tenancies = new Map<string, TenancyState>();

  const bucket = (name: string, compartmentId: string, namespace: string): Bucket => ({
    name,
    namespace,
    compartmentId,
    etag: `etag-${name}`,
    timeCreated: '2026-01-01T00:00:00.000Z',
  });
  const instance = (id: string, displayName: string, compartmentId: string): Instance => ({
    id,
    displayName,
    lifecycleState: 'RUNNING',
    shape: 'VM.Standard.A1.Flex',
    compartmentId,
  });
  const vcn = (id: string, displayName: string, cidrBlock: string, compartmentId: string): Vcn => ({
    id,
    displayName,
    lifecycleState: 'AVAILABLE',
    cidrBlocks: [cidrBlock],
    compartmentId,
  });
  const ipsec = (id: string, displayName: string, compartmentId: string): IpsecConnection => ({
    id,
    displayName,
    lifecycleState: 'AVAILABLE',
    compartmentId,
  });
  const bastion = (id: string, name: string, compartmentId: string): Bastion => ({
    id,
    name,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const volumeBackup = (id: string, displayName: string, compartmentId: string): VolumeBackup => ({
    id,
    displayName,
    lifecycleState: 'AVAILABLE',
    compartmentId,
  });
  const loadBalancer = (id: string, displayName: string, compartmentId: string): LoadBalancer => ({
    id,
    displayName,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const autonomousDatabase = (
    id: string,
    displayName: string,
    dbName: string,
    compartmentId: string,
  ): AutonomousDatabase => ({
    id,
    displayName,
    dbName,
    lifecycleState: 'AVAILABLE',
    compartmentId,
  });
  const dbSystem = (id: string, displayName: string, compartmentId: string): DbSystem => ({
    id,
    displayName,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const nosqlTable = (id: string, name: string, compartmentId: string): NosqlTable => ({
    id,
    name,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const logGroup = (id: string, displayName: string, compartmentId: string): LogGroup => ({
    id,
    displayName,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const dashboardGroup = (
    id: string,
    displayName: string,
    compartmentId: string,
  ): DashboardGroup => ({ id, displayName, lifecycleState: 'ACTIVE', compartmentId });
  const dashboard = (
    id: string,
    displayName: string,
    dashboardGroupId: string,
    compartmentId: string,
  ): Dashboard => ({
    id,
    displayName,
    lifecycleState: 'ACTIVE',
    dashboardGroupId,
    compartmentId,
  });
  const apmDomain = (id: string, displayName: string, compartmentId: string): ApmDomain => ({
    id,
    displayName,
    lifecycleState: 'ACTIVE',
    compartmentId,
  });
  const alarm = (
    id: string,
    displayName: string,
    severity: string,
    compartmentId: string,
  ): Alarm => ({
    id,
    displayName,
    severity,
    lifecycleState: 'ACTIVE',
    isEnabled: true,
    compartmentId,
  });

  tenancies.set(DEFAULT_TENANCY, {
    namespace: 'control-default',
    buckets: [
      bucket('control-assets', DEFAULT_TENANCY, 'control-default'),
      bucket('control-backups', DEFAULT_TENANCY, 'control-default'),
      bucket('control-logs', DEFAULT_TENANCY, 'control-default'),
    ],
    instances: [
      instance('ocid1.instance.oc1.iad.controlapi', 'control-api', DEFAULT_TENANCY),
      instance('ocid1.instance.oc1.iad.controlweb', 'control-web', DEFAULT_TENANCY),
      instance('ocid1.instance.oc1.iad.controlworker', 'control-worker', DEFAULT_TENANCY),
    ],
    vcns: [vcn('ocid1.vcn.oc1.iad.control', 'control-vcn', '10.0.0.0/16', DEFAULT_TENANCY)],
    loadBalancers: [
      loadBalancer('ocid1.loadbalancer.oc1.iad.control', 'control-lb', DEFAULT_TENANCY),
    ],
    networkLoadBalancers: [
      loadBalancer('ocid1.networkloadbalancer.oc1.iad.control', 'control-nlb', DEFAULT_TENANCY),
    ],
    ipsecConnections: [
      ipsec('ocid1.ipsecconnection.oc1.iad.control', 'control-vpn', DEFAULT_TENANCY),
    ],
    bastions: [bastion('ocid1.bastion.oc1.iad.control', 'control-bastion', DEFAULT_TENANCY)],
    volumeBackups: [
      volumeBackup('ocid1.volumebackup.oc1.iad.controla', 'control-data-20261201', DEFAULT_TENANCY),
      volumeBackup('ocid1.volumebackup.oc1.iad.controlb', 'control-data-20261208', DEFAULT_TENANCY),
    ],
    bootVolumeBackups: [
      volumeBackup(
        'ocid1.bootvolumebackup.oc1.iad.control',
        'control-boot-20261208',
        DEFAULT_TENANCY,
      ),
    ],
    autonomousDatabases: [
      autonomousDatabase(
        'ocid1.autonomousdatabase.oc1.iad.controladb',
        'control-adb',
        'CONTROL',
        DEFAULT_TENANCY,
      ),
      autonomousDatabase(
        'ocid1.autonomousdatabase.oc1.iad.controlanalytics',
        'control-analytics',
        'ANALYTICS',
        DEFAULT_TENANCY,
      ),
      autonomousDatabase(
        'ocid1.autonomousdatabase.oc1.iad.controlreporting',
        'control-reporting',
        'REPORTING',
        DEFAULT_TENANCY,
      ),
    ],
    mysqlDbSystems: [
      dbSystem('ocid1.mysqldbsystem.oc1.iad.controlmysql', 'control-mysql', DEFAULT_TENANCY),
    ],
    nosqlTables: [
      nosqlTable('ocid1.nosqltable.oc1.iad.controlkv', 'control-kv', DEFAULT_TENANCY),
      nosqlTable('ocid1.nosqltable.oc1.iad.controlsessions', 'control-sessions', DEFAULT_TENANCY),
      nosqlTable('ocid1.nosqltable.oc1.iad.controlevent', 'control-events', DEFAULT_TENANCY),
    ],
    logGroups: [
      logGroup('ocid1.loggroup.oc1.iad.controlapp', 'control-app-logs', DEFAULT_TENANCY),
      logGroup('ocid1.loggroup.oc1.iad.controlaudit', 'control-audit-logs', DEFAULT_TENANCY),
    ],
    apmDomains: [apmDomain('ocid1.apmdomain.oc1.iad.control', 'control-apm', DEFAULT_TENANCY)],
    dashboardGroups: [
      dashboardGroup(
        'ocid1.consoledashboardgroup.oc1.iad.control',
        'control-dashboards',
        DEFAULT_TENANCY,
      ),
    ],
    dashboards: [
      dashboard(
        'ocid1.consoledashboard.oc1.iad.control',
        'control-overview',
        'ocid1.consoledashboardgroup.oc1.iad.control',
        DEFAULT_TENANCY,
      ),
    ],
    alarms: [
      alarm('ocid1.alarm.oc1.iad.control5xx', 'control-api-5xx', 'CRITICAL', DEFAULT_TENANCY),
      alarm(
        'ocid1.alarm.oc1.iad.controllatency',
        'control-api-latency',
        'WARNING',
        DEFAULT_TENANCY,
      ),
      alarm('ocid1.alarm.oc1.iad.controlerrors', 'control-api-errors', 'ERROR', DEFAULT_TENANCY),
    ],
    workRequests: new Map(),
    topics: new Map([[DEFAULT_ONS_TOPIC, { id: DEFAULT_ONS_TOPIC, messages: [] }]]),
  });

  tenancies.set(WORK_TENANCY, {
    namespace: 'control-work',
    buckets: [bucket('payroll-assets', WORK_TENANCY, 'control-work')],
    instances: [instance('ocid1.instance.oc1.iad.payrollapi', 'payroll-api', WORK_TENANCY)],
    vcns: [vcn('ocid1.vcn.oc1.iad.workload', 'workload-vcn', '10.1.0.0/16', WORK_TENANCY)],
    loadBalancers: [loadBalancer('ocid1.loadbalancer.oc1.iad.payroll', 'payroll-lb', WORK_TENANCY)],
    networkLoadBalancers: [
      loadBalancer('ocid1.networkloadbalancer.oc1.iad.payroll', 'payroll-nlb', WORK_TENANCY),
    ],
    ipsecConnections: [ipsec('ocid1.ipsecconnection.oc1.iad.payroll', 'payroll-vpn', WORK_TENANCY)],
    bastions: [],
    volumeBackups: [
      volumeBackup('ocid1.volumebackup.oc1.iad.payroll', 'payroll-data-20261208', WORK_TENANCY),
    ],
    bootVolumeBackups: [],
    autonomousDatabases: [
      autonomousDatabase(
        'ocid1.autonomousdatabase.oc1.iad.payrolladb',
        'payroll-adb',
        'PAYROLL',
        WORK_TENANCY,
      ),
    ],
    mysqlDbSystems: [
      dbSystem('ocid1.mysqldbsystem.oc1.iad.payrollmysql', 'payroll-mysql', WORK_TENANCY),
    ],
    nosqlTables: [nosqlTable('ocid1.nosqltable.oc1.iad.payrollkv', 'payroll-kv', WORK_TENANCY)],
    logGroups: [logGroup('ocid1.loggroup.oc1.iad.payroll', 'payroll-logs', WORK_TENANCY)],
    apmDomains: [apmDomain('ocid1.apmdomain.oc1.iad.payroll', 'payroll-apm', WORK_TENANCY)],
    dashboardGroups: [
      dashboardGroup(
        'ocid1.consoledashboardgroup.oc1.iad.payroll',
        'payroll-dashboards',
        WORK_TENANCY,
      ),
    ],
    dashboards: [
      dashboard(
        'ocid1.consoledashboard.oc1.iad.payroll',
        'payroll-overview',
        'ocid1.consoledashboardgroup.oc1.iad.payroll',
        WORK_TENANCY,
      ),
    ],
    alarms: [alarm('ocid1.alarm.oc1.iad.payroll5xx', 'payroll-5xx', 'CRITICAL', WORK_TENANCY)],
    workRequests: new Map(),
    topics: new Map([[WORK_ONS_TOPIC, { id: WORK_ONS_TOPIC, messages: [] }]]),
  });

  return tenancies;
}
