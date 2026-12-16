'use client';

import type { DataTableColumn } from '@/components/data-table/types';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import {
  accountLabel,
  lastMeasured,
  QUOTA_STATE_RANK,
  rowUnknown,
  usedLimit,
  type QuotaRow,
} from './model';
import { HistoryLink, ProviderAccount, RemainingReset, Status } from './quota-cells';

/** The desktop columns, shared with the cards through the same row model. */
export const quotaColumns: DataTableColumn<QuotaRow>[] = [
  {
    id: 'provider',
    header: 'Provider / Account',
    value: (row) => `${providerLabel(row.provider)} ${accountLabel(row)}`,
    sortable: true,
    cell: (row) => (
      <HistoryLink row={row}>
        <ProviderAccount row={row} />
      </HistoryLink>
    ),
  },
  {
    id: 'capability',
    header: 'Capability',
    value: (row) => capabilityLabel(row.capability),
    sortable: true,
    cell: (row) => capabilityLabel(row.capability),
  },
  {
    id: 'used',
    header: 'Used / Limit',
    value: (row) => (rowUnknown(row) ? undefined : (row.report?.usage?.used ?? undefined)),
    sortable: true,
    tdClassName: 'tabular-nums',
    cell: (row) => (rowUnknown(row) ? '—' : usedLimit(row.report)),
  },
  {
    id: 'remaining',
    header: 'Remaining / reset',
    value: (row) => row.report?.headroomPercent ?? undefined,
    sortable: true,
    cell: (row) => <RemainingReset row={row} />,
  },
  {
    id: 'last-measured',
    header: 'Last measured',
    value: (row) => {
      const observedAt = row.report?.measurement?.observedAt;
      return observedAt ? Date.parse(observedAt) : undefined;
    },
    sortable: true,
    sortDescFirst: true,
    tdClassName: 'text-xs',
    cell: (row) => lastMeasured(row.report),
  },
  {
    id: 'status',
    header: 'Quota state',
    value: (row) => QUOTA_STATE_RANK[row.state],
    sortable: true,
    cell: (row) => <Status row={row} />,
  },
];

/** The column ids the URL may carry; anything else falls back to the initial sort. */
export const quotaSortableColumnIds = quotaColumns
  .filter((column) => column.sortable)
  .map((column) => column.id);

/** Columns whose first click sorts descending, read from their own definition. */
export const quotaDescFirstColumnIds = quotaColumns
  .filter((column) => column.sortDescFirst)
  .map((column) => column.id);
