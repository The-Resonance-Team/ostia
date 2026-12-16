'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { FlowDefinition, ProviderName } from '@ostia/contracts';
import { EmptyState } from '@/components/api-state';
import { Button } from '@/components/ui/button';
import type { ConnectionDirectory } from '../../model';
import { providerDetailHref, updateQuery } from '../path';
import { ConnectProviderBanner } from './connect-banner';
import {
  defaultFilters,
  filterQuery,
  filterRows,
  parseFilters,
  type ServiceFilters,
} from './filters';
import { connectBanner, serviceRows } from './model';
import { ServiceTable } from './service-table';
import { ServiceToolbar } from './toolbar';

export type CatalogError = { message: string; retry: () => void };

/**
 * One Provider's service directory: filters live in the URL, rows group every
 * Account and Flow behind a Capability, and the connect banner disappears once
 * the Provider has an Account.
 */
export function ServiceDirectory({
  provider,
  directory,
  capability,
  flows,
  catalogError,
  onRefresh,
}: {
  provider: ProviderName;
  directory: ConnectionDirectory;
  capability?: string;
  flows: readonly FlowDefinition[];
  catalogError?: CatalogError;
  onRefresh: () => void;
}) {
  const params = useSearchParams();
  const [filters, setFilters] = useState<ServiceFilters>(() => parseFilters(params));
  // The search box filters while typing but reaches the URL on Enter: writing
  // the URL re-renders the page from its params, and doing that per keystroke
  // would replace the focused input under the operator.
  const [search, setSearch] = useState(filters.q);
  const live = { ...filters, q: search };
  const change = (values: Partial<Record<keyof ServiceFilters, string | null>>) => {
    const next = { ...live };
    for (const [key, value] of Object.entries(values) as [keyof ServiceFilters, string | null][]) {
      (next as Record<string, string>)[key] = value ?? defaultFilters[key];
    }
    setFilters(next);
    setSearch(next.q);
    updateQuery(filterQuery(next));
  };
  const reset = () => {
    setFilters(defaultFilters);
    setSearch('');
    updateQuery(filterQuery(defaultFilters));
  };
  const scoped = useMemo(
    () => ({
      ...directory,
      connections: directory.connections.filter((entry) => entry.provider === provider),
    }),
    [directory, provider],
  );
  const rows = useMemo(() => serviceRows(scoped, flows), [scoped, flows]);
  const shown = filterRows(rows, live).filter(
    (row) => !capability || row.capability === capability,
  );
  const banner = connectBanner(rows, provider);
  const returnTo = providerDetailHref(provider, {
    tab: 'services',
    capability,
    ...filterQuery(live),
  });
  return (
    <div className="space-y-3">
      <ServiceToolbar
        filters={live}
        search={search}
        onSearch={setSearch}
        onSearchSubmit={() => change({ q: search })}
        rows={rows}
        shown={shown.length}
        onChange={change}
        onReset={reset}
        onRefresh={onRefresh}
        busy={false}
      />
      {catalogError && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-sm"
        >
          <span className="text-muted-foreground">
            Access Flows are unavailable. {catalogError.message}
          </span>
          <Button size="sm" variant="outline" onClick={catalogError.retry}>
            Retry
          </Button>
        </div>
      )}
      {banner && (
        <ConnectProviderBanner
          banner={banner}
          href={providerDetailHref(provider, { tab: 'accounts' })}
        />
      )}
      {rows.length === 0 ? (
        <EmptyState
          title="No services registered"
          description="This provider declares no service that the Control API serves yet."
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No matching services"
          description="Search by a product name such as R2, D1, or Redis."
          action={
            <Button variant="outline" onClick={reset}>
              Reset filters
            </Button>
          }
        />
      ) : (
        <>
          <ServiceTable rows={shown} returnTo={returnTo} />
        </>
      )}
    </div>
  );
}
