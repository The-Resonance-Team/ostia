import { CAPABILITIES, type Capability, type FlowDefinition } from '@ostia/contracts';
import type { Connection, ConnectionDirectory } from '../../model';
import {
  connectionReason,
  connectionStatus,
  connectionStatuses,
  hasUnavailableRead,
  type ConnectionStatus,
} from '@/lib/connection-status';
import { credentialsScopeHref, scopedHref } from '@/lib/control-links';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';

/**
 * The Services tab groups the Capability vocabulary for browsing. Category is
 * a display grouping only: the domain term is Capability.
 */
export const SERVICE_CATEGORIES = [
  'data',
  'compute',
  'network',
  'messaging',
  'observe',
  'ai',
] as const;

export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export const categoryLabels: Record<ServiceCategory, string> = {
  data: 'Data',
  compute: 'Compute',
  network: 'Network',
  messaging: 'Messaging',
  observe: 'Observe',
  ai: 'AI',
};

const categoryOf: Record<Capability, ServiceCategory> = {
  notifications: 'messaging',
  network: 'network',
  database: 'data',
  storage: 'data',
  cache: 'data',
  queue: 'messaging',
  compute: 'compute',
  monitoring: 'observe',
  ai: 'ai',
  search: 'ai',
};

export function categoryOfCapability(capability: Capability): ServiceCategory {
  return categoryOf[capability];
}

/** The adapter depths a service offers, from its registered surfaces. */
export const OPERATIONS = ['inventory', 'act', 'provision'] as const;
export type Operation = (typeof OPERATIONS)[number];

export const operationLabels: Record<Operation, string> = {
  inventory: 'Inventory',
  act: 'Act',
  provision: 'Provision',
};

/** A service can be used when its access check passed or it needs no check. */
export function isUsable(status: ConnectionStatus): boolean {
  return status === 'verified' || status === 'unsupported';
}

/**
 * Best usable state first: a row reports what the operator can use. A
 * configured account with a rejected check outranks an unconfigured one, so a
 * real problem is never hidden behind "Needs setup".
 */
const bestOrder: readonly ConnectionStatus[] = [
  'verified',
  'unsupported',
  'unverified',
  'unavailable',
  'historyUnavailable',
  'rejected',
  'incomplete',
];

export function bestConnectionStatus(
  statuses: readonly ConnectionStatus[],
): ConnectionStatus | undefined {
  return statuses.toSorted((a, b) => bestOrder.indexOf(a) - bestOrder.indexOf(b))[0];
}

export type ServiceConnection = {
  connection: Connection;
  status: ConnectionStatus;
  flows: readonly FlowDefinition[];
};

export type ServiceRow = {
  capability: Capability;
  category: ServiceCategory;
  connections: readonly ServiceConnection[];
  accounts: readonly string[];
  configuredAccounts: readonly string[];
  operations: readonly Operation[];
  /** The best connection status across Accounts. */
  status: ConnectionStatus;
  /** Why the best connection has that status. */
  reason: string;
  /** Connections whose status is usable (verified or configuration only). */
  ready: number;
};

function operationsOf(connections: readonly Connection[]): Operation[] {
  const operations: Operation[] = ['inventory'];
  if (connections.some(({ act }) => act)) operations.push('act');
  if (connections.some(({ provisionKinds }) => provisionKinds.length > 0))
    operations.push('provision');
  return operations;
}

/** One row per Capability that the directory reports for the Provider. */
export function serviceRows(
  directory: ConnectionDirectory,
  flows: readonly FlowDefinition[],
): ServiceRow[] {
  return CAPABILITIES.flatMap((capability) => {
    const connections = directory.connections.filter((row) => row.capability === capability);
    if (!connections.length) return [];
    const entries = connections.map((connection): ServiceConnection => {
      const own = flows.filter(
        (flow) => flow.provider === connection.provider && flow.capability === capability,
      );
      const status = connectionStatus(connection);
      return {
        connection,
        status,
        flows: own,
      };
    });
    const status = bestConnectionStatus(entries.map((entry) => entry.status)) ?? 'incomplete';
    const best = entries.find((entry) => entry.status === status) ?? entries[0]!;
    const ready = entries.filter((entry) => isUsable(entry.status)).length;
    return [
      {
        capability,
        category: categoryOfCapability(capability),
        connections: entries,
        accounts: [...new Set(connections.map(({ account }) => account))],
        configuredAccounts: [
          ...new Set(
            connections.filter(({ configured }) => configured).map(({ account }) => account),
          ),
        ],
        operations: operationsOf(connections),
        status,
        reason: bestReason(best, entries),
        ready,
      },
    ];
  });
}

function bestReason(entry: ServiceConnection, entries: readonly ServiceConnection[]): string {
  if (entry.status === 'verified' && entries.length > 1) {
    const verified = entries.filter(({ status }) => status === 'verified').length;
    return `${verified} of ${entries.length} connections verified`;
  }
  if (entry.status === 'unsupported') return 'No remote access check';
  return connectionReason(entry.connection);
}

/** The service's product names for each Provider, for search and display. */
export function productNames(row: Pick<ServiceRow, 'capability' | 'connections'>): string[] {
  return [
    ...new Set(
      row.connections.map(
        ({ connection }) => serviceProduct(connection.provider, row.capability).name,
      ),
    ),
  ];
}

export const partialServiceStatus = { label: 'Partial access', tone: 'warning' } as const;
export type ServiceStatus = ConnectionStatus | 'partial';

export function displayedServiceStatus(row: ServiceRow): ServiceStatus {
  return row.ready > 0 && row.connections.some(({ connection }) => hasUnavailableRead(connection))
    ? 'partial'
    : row.status;
}

export function serviceStatusInfo(row: ServiceRow) {
  const status = displayedServiceStatus(row);
  return status === 'partial' ? partialServiceStatus : connectionStatuses[status];
}

/** The connection that decides a row's status, reason and action. */
export function bestConnection(row: ServiceRow): ServiceConnection {
  return row.connections.find(({ status }) => status === row.status) ?? row.connections[0]!;
}

export type ServiceAction = 'connect' | 'fix' | 'open';

export function actionFor(status: ConnectionStatus): ServiceAction {
  if (isUsable(status)) return 'open';
  return status === 'incomplete' ? 'connect' : 'fix';
}

export const actionLabels: Record<ServiceAction, string> = {
  connect: 'Connect',
  fix: 'Fix',
  open: 'Open',
};

/** Connect and Fix open credentials for the selected Account and Service. */
export function actionHref(
  action: ServiceAction,
  { provider, account, capability }: Pick<Connection, 'provider' | 'account' | 'capability'>,
  returnTo?: string,
): string {
  if (action === 'open') return scopedHref('/inventory', { provider, account, capability });
  return credentialsScopeHref({ provider, account, capability }, returnTo);
}

export type ConnectBanner = { provider: string; services: readonly Capability[] };

/**
 * The one Provider to offer connecting: enabled, with no configured account,
 * and the most services. A selected Provider narrows it to that Provider.
 */
export function connectBanner(
  rows: readonly ServiceRow[],
  provider?: string,
): ConnectBanner | undefined {
  const candidates = new Map<
    string,
    { provider: string; services: Set<Capability>; connected: boolean }
  >();
  for (const row of rows) {
    for (const { connection } of row.connections) {
      const entry = candidates.get(connection.provider) ?? {
        provider: connection.provider,
        services: new Set<Capability>(),
        connected: false,
      };
      entry.services.add(row.capability);
      if (connection.configured) entry.connected = true;
      candidates.set(connection.provider, entry);
    }
  }
  const best = [...candidates.values()]
    .filter((entry) => !entry.connected && (!provider || entry.provider === provider))
    .toSorted(
      (a, b) =>
        b.services.size - a.services.size ||
        providerLabel(a.provider).localeCompare(providerLabel(b.provider)),
    )[0];
  return (
    best && {
      provider: best.provider,
      services: CAPABILITIES.filter((capability) => best.services.has(capability)),
    }
  );
}

/** Every tab filter, mirrored into the URL search params. */
export type ServiceFilters = {
  q: string;
  category: ServiceCategory | 'all';
  capability: Capability | 'all';
  operation: Operation | 'all';
  status: ServiceStatus | 'all';
};

export const defaultFilters: ServiceFilters = {
  q: '',
  category: 'all',
  capability: 'all',
  operation: 'all',
  status: 'all',
};

type FilterParams = { get(name: string): string | null };

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | 'all' {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : 'all';
}

/** Reads the filters from the URL; an unknown value falls back to all. */
export function parseFilters(params: FilterParams): ServiceFilters {
  return {
    q: params.get('q') ?? '',
    category: oneOf(params.get('category'), SERVICE_CATEGORIES),
    capability: oneOf(params.get('capability'), CAPABILITIES),
    operation: oneOf(params.get('operation'), OPERATIONS),
    status: oneOf(
      params.get('status'),
      statusOptions.map(({ value }) => value),
    ),
  };
}

/** The URL query for these filters: a default value removes its param. */
export function filterQuery(filters: ServiceFilters): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(filters).map(([key, value]) => [key, value && value !== 'all' ? value : null]),
  );
}

export function hasFilters(filters: ServiceFilters): boolean {
  return (Object.keys(filters) as (keyof ServiceFilters)[]).some(
    (key) => filters[key] !== defaultFilters[key],
  );
}

function searchText(row: ServiceRow): string {
  return [
    row.capability,
    capabilityLabel(row.capability),
    categoryLabels[row.category],
    ...productNames(row),
    ...row.accounts,
  ]
    .join(' ')
    .toLowerCase();
}

export function matchesFilters(row: ServiceRow, filters: ServiceFilters): boolean {
  const term = filters.q.trim().toLowerCase();
  return (
    (filters.category === 'all' || row.category === filters.category) &&
    (filters.capability === 'all' || row.capability === filters.capability) &&
    (filters.operation === 'all' || row.operations.includes(filters.operation)) &&
    (filters.status === 'all' || displayedServiceStatus(row) === filters.status) &&
    (!term || searchText(row).includes(term))
  );
}

export function filterRows(rows: readonly ServiceRow[], filters: ServiceFilters): ServiceRow[] {
  return rows.filter((row) => matchesFilters(row, filters));
}

/** The Category options that hold a listed Capability. */
export function categoryOptions(rows: readonly ServiceRow[]): ServiceCategory[] {
  return SERVICE_CATEGORIES.filter((category) => rows.some((row) => row.category === category));
}

/** The Capability options that have a row, in the registry's order. */
export function capabilityOptions(rows: readonly ServiceRow[]): Capability[] {
  return CAPABILITIES.filter((capability) => rows.some((row) => row.capability === capability));
}

export const operationOptions = OPERATIONS.map((operation) => ({
  value: operation,
  label: operationLabels[operation],
}));

/** The status filter options: every shared Connection status. */
export const statusOptions: { value: ServiceStatus; label: string }[] = [
  { value: 'partial', label: partialServiceStatus.label },
  ...(Object.entries(connectionStatuses) as [ConnectionStatus, { label: string }][]).map(
    ([value, { label }]) => ({ value, label }),
  ),
];
