'use client';

import type { ReactTable, RowData } from '@tanstack/react-table';
import { TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import type { DataTableFeatures } from './features';
import { SortIcon } from './sort-icon';

/** The header row: a sortable column becomes a button with aria-sort. */
export function DataTableHeader<TData extends RowData>({
  table,
  headerRowClassName,
}: {
  table: ReactTable<DataTableFeatures, TData>;
  headerRowClassName?: string;
}) {
  return (
    <TableHeader>
      {table.getHeaderGroups().map((headerGroup) => (
        <TableRow key={headerGroup.id} className={headerRowClassName}>
          {headerGroup.headers.map((header) => {
            const sorted = header.column.getIsSorted();
            const meta = header.column.columnDef.meta;
            return (
              <TableHead
                key={header.id}
                aria-sort={
                  header.column.getCanSort()
                    ? sorted === 'asc'
                      ? 'ascending'
                      : sorted === 'desc'
                        ? 'descending'
                        : 'none'
                    : undefined
                }
                className={cn(meta?.className, meta?.thClassName)}
              >
                {header.isPlaceholder ? null : header.column.getCanSort() ? (
                  <button
                    type="button"
                    onClick={header.column.getToggleSortingHandler()}
                    className={cn(
                      'inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground',
                      sorted && 'text-foreground',
                    )}
                  >
                    <table.FlexRender header={header} />
                    <SortIcon direction={sorted} />
                  </button>
                ) : (
                  <table.FlexRender header={header} />
                )}
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );
}
