'use client';

import { Suspense, useCallback, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PROVIDER_NAMES, type AnalyticsReport } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { useApiResource } from '@/hooks/use-api-resource';
import { CAPABILITIES, fetchAdapterSurfaces } from '@/lib/control-api';
import { fetchAnalytics } from '@/lib/flow-api';
import { HeadroomPanel } from './headroom-chart';
import {
  compactRangeLabel,
  defaultCustomDates,
  parseRange,
  rangeLabels,
  rangeWindow,
  type AnalyticsRange,
} from './range';
import { ScopeCoverage } from './scope-coverage';
import type { SortDirection, SortKey } from './scope-coverage-model';
import { AnalyticsToolbar, type GroupBy } from './toolbar';

export function Analytics() {
  return (
    <>
      <ControlHeader section="History" trail={[{ label: 'Analytics' }]} />
      <Main className="space-y-3">
        <PageHeading
          title="Analytics"
          description="See which scopes can route, how much allowance is left, and what is still unmeasured."
        />
        <Suspense fallback={<ApiLoadingState label="Loading analytics" />}>
          <Workspace />
        </Suspense>
      </Main>
    </>
  );
}

function Workspace() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const group: GroupBy = params.get('group') === 'provider' ? 'provider' : 'service';
  const provider = PROVIDER_NAMES.find((item) => item === params.get('provider'));
  const capability = CAPABILITIES.find((item) => item === params.get('capability'));
  const account = params.get('account') ?? undefined;
  const selection = parseRange(params);
  const sort: SortKey =
    params.get('sort') === 'headroom'
      ? 'headroom'
      : params.get('sort') === 'last-measured'
        ? 'last-measured'
        : params.get('sort') === 'used'
          ? 'used'
          : 'status';
  const dir: SortDirection =
    params.get('dir') === 'desc' || params.get('dir') === 'asc'
      ? (params.get('dir') as SortDirection)
      : sort === 'last-measured'
        ? 'desc'
        : 'asc';
  // Key the window on the URL's range params: sorting or grouping must not
  // slide the window (and refetch) under the operator.
  const rangeKey = ['range', 'from', 'to']
    .map((name) => `${name}=${params.get(name) ?? ''}`)
    .join('&');
  const range = useMemo(() => rangeWindow(parseRange(new URLSearchParams(rangeKey))), [rangeKey]);

  const update = useCallback(
    (values: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [name, value] of Object.entries(values)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const directory = useApiResource(fetchAdapterSurfaces);
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchAnalytics({ provider, capability, account, from: range.from, to: range.to }, signal),
    [provider, capability, account, range.from, range.to],
  );
  const { resource, reload } = useApiResource(load);
  const surfaces = directory.resource.status === 'ready' ? directory.resource.data : [];
  const providers = PROVIDER_NAMES.filter((name) =>
    surfaces.some(
      (scope) => scope.provider === name && (!capability || scope.capability === capability),
    ),
  );
  const services = CAPABILITIES.filter(
    (name) =>
      !provider ||
      surfaces.some((scope) => scope.capability === name && scope.provider === provider),
  );
  const accounts = [
    ...new Set(
      surfaces
        .filter(
          (scope) =>
            scope.provider === provider && (!capability || scope.capability === capability),
        )
        .map((scope) => scope.account),
    ),
  ].toSorted();

  const topRangeLabel =
    resource.status === 'ready'
      ? compactRangeLabel(selection.range, resource.data.from, resource.data.to)
      : undefined;
  const reset = () => router.replace(pathname, { scroll: false });
  const onRange = (value: AnalyticsRange) => {
    if (value === 'custom') update({ range: 'custom', ...defaultCustomDates() });
    else update({ range: value === '7d' ? null : value, from: null, to: null });
  };
  const onSort = (key: SortKey) => {
    if (key === sort) {
      update({ sort: key === 'status' ? null : key, dir: dir === 'asc' ? 'desc' : 'asc' });
      return;
    }
    update({ sort: key === 'status' ? null : key, dir: key === 'last-measured' ? 'desc' : 'asc' });
  };

  return (
    <>
      <section className="bg-card divide-y overflow-hidden rounded-xl border">
        <AnalyticsToolbar
          group={group}
          service={capability}
          provider={provider}
          account={account}
          services={services}
          providers={providers}
          accounts={accounts}
          selection={selection}
          summary={resource.status === 'ready' ? resource.data.summary : undefined}
          rangeLabel={topRangeLabel}
          onGroup={(value) => update({ group: value === 'service' ? null : value })}
          onService={(value) => update({ capability: value, account: null })}
          onProvider={(value) => update({ provider: value, account: null })}
          onAccount={(value) => update({ account: value })}
          onRange={onRange}
          onCustomRange={({ from, to }) => {
            if (from && to) update({ from, to });
          }}
          onReset={reset}
        />
        {resource.status === 'loading' && (
          <div className="p-3">
            <ApiLoadingState label="Loading stored quota measurements" />
          </div>
        )}
        {resource.status === 'error' && (
          <div className="p-3">
            <ApiErrorState message={resource.message} onRetry={reload} />
          </div>
        )}
        {resource.status === 'ready' && (
          <AnalyticsReportView
            report={resource.data}
            group={group}
            sort={sort}
            dir={dir}
            selection={selection}
            onSort={onSort}
            onReset={reset}
            onWiden={() => update({ range: '30d', from: null, to: null })}
          />
        )}
      </section>
    </>
  );
}

function AnalyticsReportView({
  report,
  group,
  sort,
  dir,
  selection,
  onSort,
  onReset,
  onWiden,
}: {
  report: AnalyticsReport;
  group: GroupBy;
  sort: SortKey;
  dir: SortDirection;
  selection: ReturnType<typeof parseRange>;
  onSort: (key: SortKey) => void;
  onReset: () => void;
  onWiden: () => void;
}) {
  const label = rangeLabel(selection.range, report.from, report.to);
  return (
    <>
      <HeadroomPanel report={report} rangeLabel={label} onWiden={onWiden} onReset={onReset} />
      <ScopeCoverage
        series={report.series}
        group={group}
        sort={sort}
        dir={dir}
        onSort={onSort}
        onReset={onReset}
      />
    </>
  );
}

function formatRangeDate(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function rangeLabel(range: AnalyticsRange, from: string, to: string) {
  return `${rangeLabels[range]} · ${formatRangeDate(from)} – ${formatRangeDate(to)}`;
}
