'use client';

import { Suspense, useCallback, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { DataTable } from '@/components/data-table/data-table';
import { parseSorting, sortingParams } from '@/components/data-table/sort-params';
import { Main } from '@/components/layout/main';
import { quotaTones } from '@/components/quota-bar';
import { ScopeSelect } from '@/components/scope-select';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  CAPABILITIES,
  fetchAdapterSurfaces,
  fetchQuotas,
  type Capability,
} from '@/lib/control-api';
import { capabilityLabel, providerLabel, quotaLabels } from '@/lib/operations-display';
import {
  filterQuotaRows,
  parseQuotaFilters,
  quotaBucket,
  quotaRows,
  quotaSummary,
  QUOTA_BUCKET_LABELS,
  QUOTA_STATUSES,
  sortQuotaRows,
  type QuotaBucket,
  type QuotaFilters,
  type QuotaRow,
  type QuotaStatus,
  type QuotaSummary,
} from './model';
import { QuotaCard } from './quota-card';
import { quotaColumns, quotaDescFirstColumnIds, quotaSortableColumnIds } from './quota-columns';

/** Stable empty fallback: a fresh [] would rebuild the table model every render. */
const NO_ROWS: QuotaRow[] = [];

export function Quotas() {
  return (
    <>
      <ControlHeader section="Quotas" trail={[{ label: 'Analytics' }]} />
      <Main className="space-y-5">
        <PageHeading
          title="Quotas"
          description="Every Provider account and service, with its allowance, reset window and the reason a scope is unknown."
        />
        <Suspense fallback={<ApiLoadingState label="Loading quotas" />}>
          <QuotaWorkspace />
        </Suspense>
      </Main>
    </>
  );
}

function Summary({
  summary,
  active,
  onSelect,
}: {
  summary: QuotaSummary;
  active: QuotaStatus | 'all';
  onSelect: (status: QuotaStatus | 'all') => void;
}) {
  return (
    <section aria-label="Quota summary" className="flex flex-wrap items-center gap-2">
      {QUOTA_STATUSES.map((status) => (
        <button
          key={status}
          type="button"
          aria-pressed={active === status}
          onClick={() => onSelect(active === status ? 'all' : status)}
          className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <StatusPill tone={quotaTones[status]}>
            {quotaLabels[status]} <span className="tabular-nums">{summary[status]}</span>
          </StatusPill>
        </button>
      ))}
      <span className="text-muted-foreground text-xs">Low is under 20% headroom.</span>
    </section>
  );
}

function QuotaWorkspace() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const load = useCallback(async (signal: AbortSignal) => {
    const [surfaces, reports] = await Promise.all([
      fetchAdapterSurfaces(signal),
      fetchQuotas(undefined, signal),
    ]);
    return quotaRows(surfaces, reports);
  }, []);
  const { resource, reload } = useApiResource(load);
  const rows = resource.status === 'ready' ? resource.data : NO_ROWS;
  const capabilities = CAPABILITIES.filter((capability) =>
    rows.some((row) => row.capability === capability),
  );
  const providers = [...new Set(rows.map(({ provider }) => provider))].toSorted((first, second) =>
    providerLabel(first).localeCompare(providerLabel(second)),
  );
  const filters = parseQuotaFilters(params, { providers, capabilities });
  const update = useCallback(
    (patch: Partial<Record<keyof QuotaFilters | 'sort' | 'dir', string | undefined>>) => {
      const next = new URLSearchParams(params);
      for (const [name, value] of Object.entries(patch)) {
        if (!value || value === 'all') next.delete(name);
        else next.set(name, value);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  const reset = () => router.replace(pathname, { scroll: false });
  const summary = quotaSummary(filterQuotaRows(rows, { ...filters, status: 'all' }));
  // Group order follows this order; the table then sorts inside each group.
  const visible = sortQuotaRows(filterQuotaRows(rows, filters));
  const sorting = useMemo(
    () =>
      parseSorting(params, {
        initial: [],
        allowed: quotaSortableColumnIds,
        descFirst: quotaDescFirstColumnIds,
      }),
    [params],
  );
  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater;
    update(sortingParams(next));
  };
  const groupBy = useMemo(() => ({ id: 'bucket', value: (row: QuotaRow) => quotaBucket(row) }), []);
  const dirty =
    filters.capability !== 'all' ||
    filters.provider !== 'all' ||
    filters.status !== 'all' ||
    sorting.length > 0;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <ScopeSelect
            id="quota-capability"
            label="Capability"
            hideLabel
            value={filters.capability}
            options={[
              { value: 'all', label: 'All capabilities' },
              ...capabilities.map((value) => ({ value, label: capabilityLabel(value) })),
            ]}
            onChange={(value) =>
              update({ capability: value === 'all' ? 'all' : (value as Capability) })
            }
          />
          <ScopeSelect
            id="quota-provider"
            label="Provider"
            hideLabel
            value={filters.provider}
            options={[
              { value: 'all', label: 'All providers' },
              ...providers.map((value) => ({ value, label: providerLabel(value) })),
            ]}
            onChange={(value) => update({ provider: value })}
          />
          <ScopeSelect
            id="quota-status"
            label="Quota state"
            hideLabel
            value={filters.status}
            options={[
              { value: 'all', label: 'All statuses' },
              ...QUOTA_STATUSES.map((value) => ({ value, label: quotaLabels[value] })),
            ]}
            onChange={(value) => update({ status: value as QuotaStatus | 'all' })}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={reset} disabled={!dirty}>
            <RotateCcw /> Reset
          </Button>
          <Button variant="outline" size="icon" aria-label="Refresh quotas" onClick={reload}>
            <RefreshCw />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {resource.status === 'ready' && (
          <Summary
            summary={summary}
            active={filters.status}
            onSelect={(status) => update({ status })}
          />
        )}
        {resource.status === 'loading' && <ApiLoadingState label="Reading quota reports" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (visible.length ? (
            <DataTable
              columns={quotaColumns}
              rows={visible}
              getRowKey={(row) => row.key}
              sorting={sorting}
              onSortingChange={onSortingChange}
              groupBy={groupBy}
              renderGroupHeader={({ row, rows: groupRows }) => {
                const bucket = row.getGroupingValue('bucket') as QuotaBucket;
                return (
                  <span className="text-xs font-semibold tracking-wide uppercase">
                    {QUOTA_BUCKET_LABELS[bucket]} · {groupRows.length}
                  </span>
                );
              }}
              renderCard={(row) => <QuotaCard row={row} />}
              rowClassName={() => 'relative cursor-pointer'}
              cardBreakpoint="lg"
            />
          ) : (
            <EmptyState
              title="No quotas match"
              description="No account or service matches these filters."
              action={
                <Button variant="outline" size="sm" onClick={reset}>
                  Reset filters
                </Button>
              }
            />
          ))}
      </CardContent>
    </Card>
  );
}
