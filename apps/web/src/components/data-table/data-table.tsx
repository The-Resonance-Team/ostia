'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import {
  useTable,
  type ExpandedState,
  type OnChangeFn,
  type RowData,
  type SortingState,
} from '@tanstack/react-table';
import { Table, TableBody, TableCell, TableHead, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { toColumnDef } from './columns';
import { dataTableFeatures } from './features';
import { DataTableHeader } from './data-table-header';
import type { DataTableCellContext, DataTableColumn, DataTableGroupHeaderContext } from './types';
import { useResponsiveColumnVisibility } from './use-responsive-column-visibility';
import { cardBreakpointClass, dataTable, dataTableFrame } from './variants';

export type DataTableProps<TData extends RowData> = {
  columns: DataTableColumn<TData>[];
  /** Rows in their natural order. Group order follows this order. */
  rows: TData[];
  getRowKey?: (row: TData) => string;
  /** Controlled sort; omit to let the table keep it internally. */
  sorting?: SortingState;
  onSortingChange?: OnChangeFn<SortingState>;
  /** The sort a page starts with when it does not control sorting itself. */
  initialSorting?: SortingState;
  /** One level of grouping by a value derived from the row. */
  groupBy?: { id: string; value: (row: TData) => unknown };
  renderGroupHeader?: (context: DataTableGroupHeaderContext<TData>) => ReactNode;
  /** Renders the narrow layout as cards instead of a squeezed table. */
  renderCard?: (row: TData, context: DataTableCellContext<TData>) => ReactNode;
  renderRowDetail?: (row: TData) => ReactNode;
  density?: 'default' | 'compact';
  frame?: 'bordered' | 'plain';
  /** Below this breakpoint the cards replace the table. Defaults to md. */
  cardBreakpoint?: 'sm' | 'md' | 'lg';
  /** 'single' keeps one detail row open at a time. Defaults to multiple. */
  expandMode?: 'single' | 'multiple';
  containerClassName?: string;
  tableClassName?: string;
  headerRowClassName?: string;
  rowClassName?: (row: TData) => string | undefined;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  empty?: ReactNode;
};

export function DataTable<TData extends RowData>({
  columns,
  rows,
  getRowKey,
  sorting,
  onSortingChange,
  initialSorting,
  groupBy,
  renderGroupHeader,
  renderCard,
  renderRowDetail,
  density = 'default',
  frame = 'bordered',
  cardBreakpoint = 'md',
  expandMode = 'multiple',
  containerClassName,
  tableClassName,
  headerRowClassName,
  rowClassName,
  ariaLabel,
  ariaLabelledBy,
  empty = 'No rows.',
}: DataTableProps<TData>) {
  const [internalSorting, setInternalSorting] = useState<SortingState>(initialSorting ?? []);
  // Groups start open; a table with detail rows starts folded instead.
  const [expanded, setExpanded] = useState<ExpandedState>(renderRowDetail ? {} : true);
  const sortingState = sorting ?? internalSorting;
  const columnVisibility = useResponsiveColumnVisibility(columns, groupBy?.id);

  const grouping = useMemo(() => (groupBy ? [groupBy.id] : []), [groupBy]);
  const tableColumns = useMemo(() => {
    const defs = columns.map(toColumnDef);
    if (groupBy) {
      defs.push(
        toColumnDef({
          id: groupBy.id,
          header: '',
          cell: () => null,
          value: groupBy.value,
          defaultHidden: true,
        }),
      );
    }
    return defs;
  }, [columns, groupBy]);

  const table = useTable({
    features: dataTableFeatures,
    columns: tableColumns,
    data: rows,
    getRowId: getRowKey ? (row) => getRowKey(row) : undefined,
    state: {
      sorting: sortingState,
      columnVisibility,
      grouping,
      expanded,
    },
    onSortingChange: (updater) => {
      setInternalSorting((current) =>
        typeof updater === 'function' ? updater(sorting ?? current) : updater,
      );
      onSortingChange?.(updater);
    },
    onExpandedChange: (updater) =>
      setExpanded((current) => {
        const next = typeof updater === 'function' ? updater(current) : updater;
        if (expandMode !== 'single' || next === true) return next;
        const open = Object.keys(next).filter((id) => next[id]);
        if (open.length <= 1) return next;
        // The just-opened id is appended last; keep it and close the others.
        return { [open[open.length - 1]!]: true };
      }),
    getRowCanExpand: renderRowDetail ? () => true : undefined,
    enableSortingRemoval: false,
    enableMultiSort: false,
    groupedColumnMode: false,
    // Filtering rows must not fold open groups back up.
    autoResetExpanded: false,
  });

  const colCount = table.getVisibleLeafColumns().length;
  const modelRows = table.getRowModel().rows;
  const cardContext = (row: (typeof modelRows)[number]): DataTableCellContext<TData> => ({
    row,
    expanded: row.getIsExpanded(),
    toggleExpanded: () => row.toggleExpanded(),
  });
  const groupHeader = (row: (typeof modelRows)[number]) =>
    renderGroupHeader &&
    renderGroupHeader({
      row,
      rows: row.getLeafRows().map((leaf) => leaf.original),
      collapsed: !row.getIsExpanded(),
      toggleExpanded: () => row.toggleExpanded(),
    });
  const emptyNode = <div className="text-muted-foreground py-8 text-center text-sm">{empty}</div>;

  return (
    <>
      <div
        className={cn(
          dataTableFrame({ frame }),
          renderCard && cardBreakpointClass[cardBreakpoint].table,
          containerClassName,
        )}
      >
        <Table
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          className={cn(dataTable({ density }), tableClassName)}
        >
          <DataTableHeader table={table} headerRowClassName={headerRowClassName} />
          <TableBody>
            {modelRows.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={colCount}>{emptyNode}</TableCell>
              </TableRow>
            )}
            {modelRows.map((row) =>
              row.getIsGrouped() ? (
                <TableRow key={row.id} className="hover:bg-transparent">
                  <TableHead
                    colSpan={colCount}
                    className="bg-muted/40 h-auto py-1.5 font-normal whitespace-normal"
                  >
                    {groupHeader(row) ?? (
                      <span className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                        {String(row.getGroupingValue(row.groupingColumnId ?? '') ?? '')}
                      </span>
                    )}
                  </TableHead>
                </TableRow>
              ) : (
                <Fragment key={row.id}>
                  <TableRow className={rowClassName?.(row.original)}>
                    {row.getVisibleCells().map((cell) => {
                      const meta = cell.column.columnDef.meta;
                      return (
                        <TableCell key={cell.id} className={cn(meta?.className, meta?.tdClassName)}>
                          <table.FlexRender cell={cell} />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                  {renderRowDetail && row.getIsExpanded() && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell
                        id={`${row.id}-detail`}
                        colSpan={colCount}
                        className="bg-muted/30 p-4"
                      >
                        {renderRowDetail(row.original)}
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ),
            )}
          </TableBody>
        </Table>
      </div>

      {renderCard && (
        <div className={cn('space-y-4', cardBreakpointClass[cardBreakpoint].cards)}>
          {groupBy ? (
            modelRows.length === 0 ? (
              emptyNode
            ) : (
              modelRows
                .filter((row) => row.depth === 0)
                .map((row) => (
                  <section key={row.id} className="space-y-2" aria-labelledby={`${row.id}-group`}>
                    <div className="bg-muted/50 rounded-md px-2 py-1.5">
                      <div id={`${row.id}-group`} role="heading" aria-level={2}>
                        {groupHeader(row) ?? (
                          <span className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                            {String(row.getGroupingValue(groupBy.id) ?? '')}
                          </span>
                        )}
                      </div>
                    </div>
                    {row.getIsExpanded() && (
                      <ul className="space-y-2">
                        {row.getLeafRows().map((leaf) => (
                          <li key={leaf.id}>{renderCard(leaf.original, cardContext(leaf))}</li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))
            )
          ) : modelRows.length ? (
            <ul className="space-y-2" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}>
              {modelRows.map((row) => (
                <li key={row.id}>{renderCard(row.original, cardContext(row))}</li>
              ))}
            </ul>
          ) : (
            emptyNode
          )}
        </div>
      )}
    </>
  );
}
