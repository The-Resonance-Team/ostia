'use client';

import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { EmptyState } from '@/components/api-state';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn } from '@/components/data-table/types';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  capabilityLabel,
  percentLabel,
  providerLabel,
  scopeReasonInfo,
  scopeStatusInfo,
} from '@/lib/operations-display';
import { cn } from '@/lib/utils';
import { Eligibility, Missing, ScopeCard, ScopeIdentity, timestampLabel } from './scope-row';
import {
  groupKey,
  measuredAt,
  orderByGroup,
  rowKey,
  statusRank,
  type AnalyticsSeries,
  type SortDirection,
  type SortKey,
} from './scope-coverage-model';
import type { GroupBy } from './toolbar';

const statuses = ['ready', 'blocked', 'unmeasured'] as const;

export function ScopeCoverage({
  series,
  group,
  sort,
  dir,
  onSort,
  onReset,
}: {
  series: readonly AnalyticsSeries[];
  group: GroupBy;
  sort: SortKey;
  dir: SortDirection;
  onSort: (key: SortKey) => void;
  onReset: () => void;
}) {
  // Group order follows this order; the table sorts inside each group.
  const ordered = useMemo(() => orderByGroup(series, group), [series, group]);
  const groupBy = useMemo(
    () => ({ id: 'group', value: (row: AnalyticsSeries) => groupKey(row, group) }),
    [group],
  );

  const columns = useMemo<DataTableColumn<AnalyticsSeries>[]>(() => scopeColumns(group), [group]);

  const sorting = useMemo<SortingState>(() => [{ id: sort, desc: dir === 'desc' }], [sort, dir]);
  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater;
    const [first] = next;
    if (first) onSort(first.id as SortKey);
  };

  if (series.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Scope coverage</CardTitle>
        </CardHeader>
        <CardContent>
          <EmptyState
            title="No scopes match these filters"
            description="Clear a filter to include more Provider accounts and services."
            action={
              <Button variant="outline" onClick={onReset}>
                Reset filters
              </Button>
            }
          />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="gap-2 py-3">
      <CardContent className="min-w-0">
        <h2 className="mb-1.5 text-sm font-semibold">Scope coverage</h2>
        <DataTable
          key={group}
          ariaLabel="Scope coverage"
          columns={columns}
          rows={ordered}
          getRowKey={rowKey}
          sorting={sorting}
          onSortingChange={onSortingChange}
          groupBy={groupBy}
          renderGroupHeader={({ row, rows, collapsed, toggleExpanded }) => (
            <GroupHeading
              label={groupLabel(row.getGroupingValue('group'), group)}
              rows={rows}
              collapsed={collapsed}
              onToggle={toggleExpanded}
            />
          )}
          renderCard={(row) => <ScopeCard row={row} group={group} />}
          density="compact"
          frame="plain"
          tableClassName="table-fixed"
        />
      </CardContent>
    </Card>
  );
}

function groupLabel(value: unknown, group: GroupBy): string {
  if (typeof value !== 'string') return String(value ?? '');
  return group === 'service'
    ? capabilityLabel(value as AnalyticsSeries['scope']['capability'])
    : providerLabel(value as AnalyticsSeries['scope']['provider']);
}

function GroupHeading({
  label,
  rows,
  collapsed,
  onToggle,
}: {
  label: string;
  rows: readonly AnalyticsSeries[];
  collapsed: boolean;
  onToggle: () => void;
}) {
  const counts = Object.fromEntries(
    statuses.map((status) => [status, rows.filter((row) => row.coverage.status === status).length]),
  ) as Record<(typeof statuses)[number], number>;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
        onClick={onToggle}
        className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring -ml-1 inline-flex size-5 items-center justify-center rounded-sm focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronDown
          className={cn('size-4 transition-transform', collapsed && '-rotate-90')}
          aria-hidden
        />
      </button>
      <h3 className="text-base font-semibold tracking-tight">{label}</h3>
      <span className="text-muted-foreground text-[11px]">
        {rows.length} {rows.length === 1 ? 'scope' : 'scopes'}
      </span>
      {statuses
        .filter((status) => counts[status] > 0)
        .map((status) => (
          <StatusPill
            key={status}
            tone={scopeStatusInfo[status].tone}
            className="px-1.5 text-[10px] leading-3"
          >
            {scopeStatusInfo[status].label} {counts[status]}
          </StatusPill>
        ))}
    </div>
  );
}

function scopeColumns(group: GroupBy): DataTableColumn<AnalyticsSeries>[] {
  return [
    {
      id: 'scope',
      header: 'Scope',
      cell: (row) => <ScopeIdentity scope={row.scope} group={group} withLogo />,
      thClassName: 'w-[23%]',
      tdClassName: 'max-w-64 py-1 whitespace-normal',
    },
    {
      id: 'status',
      header: 'Status',
      value: (row) => statusRank[row.coverage.status],
      sortable: true,
      cell: (row) => {
        const status = scopeStatusInfo[row.coverage.status];
        return <StatusPill tone={status.tone}>{status.label}</StatusPill>;
      },
      thClassName: 'w-[9%]',
    },
    {
      id: 'reason',
      header: 'Reason',
      cell: (row) => {
        const reason = scopeReasonInfo[row.coverage.reason];
        return (
          <span title={reason.detail} className="text-xs">
            {reason.label}
          </span>
        );
      },
      thClassName: 'w-[11%]',
      tdClassName: 'max-w-44 py-1 text-xs whitespace-normal',
    },
    {
      id: 'used',
      header: 'Used / Allowance',
      value: (row) => row.scope.usage?.used,
      sortable: true,
      align: 'end',
      thClassName: 'w-[10%]',
      tdClassName: 'tabular-nums',
      cell: (row) =>
        row.scope.usage ? (
          `${row.scope.usage.used.toLocaleString()} / ${row.scope.usage.limit.toLocaleString()}`
        ) : (
          <Missing />
        ),
    },
    {
      id: 'headroom',
      header: 'Headroom',
      value: (row) => row.scope.headroomPercent ?? undefined,
      sortable: true,
      align: 'end',
      thClassName: 'w-[8%]',
      tdClassName: 'tabular-nums',
      cell: (row) =>
        row.scope.headroomPercent === null ? <Missing /> : percentLabel(row.scope.headroomPercent),
    },
    {
      id: 'eligibility',
      header: 'Route eligibility',
      cell: (row) => <Eligibility eligibility={row.coverage.eligibility} />,
      thClassName: 'w-[12%]',
      tdClassName: 'whitespace-normal',
    },
    {
      id: 'last-measured',
      header: 'Last measured',
      value: (row) => {
        const value = measuredAt(row);
        return value === null ? undefined : Date.parse(value);
      },
      sortable: true,
      sortDescFirst: true,
      thClassName: 'w-[11%]',
      tdClassName: 'py-1 text-xs tabular-nums',
      cell: (row) => {
        const lastMeasured = measuredAt(row);
        if (!lastMeasured) return <Missing />;
        return (
          <span>
            <time dateTime={lastMeasured} title={new Date(lastMeasured).toLocaleString()}>
              {timestampLabel(lastMeasured)}
            </time>
            {row.coverage.samplesInRange === 0 && (
              <span className="text-muted-foreground block text-xs">outside range</span>
            )}
          </span>
        );
      },
    },
  ];
}
