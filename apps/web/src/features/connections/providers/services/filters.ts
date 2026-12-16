import { CAPABILITIES, type Capability } from '@ostia/contracts';
import { connectionStatuses, type ConnectionStatus } from '@/lib/connection-status';
import { capabilityLabel } from '@/lib/operations-display';
import {
  categoryLabels,
  displayedServiceStatus,
  OPERATIONS,
  operationLabels,
  partialServiceStatus,
  productNames,
  SERVICE_CATEGORIES,
  type Operation,
  type ServiceCategory,
  type ServiceRow,
  type ServiceStatus,
} from './model';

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

type Params = { get(name: string): string | null };

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | 'all' {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : 'all';
}

/** Reads the filters from the URL; an unknown value falls back to all. */
export function parseFilters(params: Params): ServiceFilters {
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
