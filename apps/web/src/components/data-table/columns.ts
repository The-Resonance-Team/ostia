import { cn } from '@/lib/utils';
import type { CellContext, ColumnDef, RowData } from '@tanstack/react-table';
import type { DataTableFeatures } from './features';
import type { DataTableCellContext, DataTableColumn } from './types';

/** Turns a DataTable column into the TanStack column definition it renders from. */
export function toColumnDef<TData extends RowData>(
  column: DataTableColumn<TData>,
): ColumnDef<DataTableFeatures, TData, unknown> {
  const meta = {
    className: column.className,
    thClassName: cn(column.align === 'end' && 'text-end', column.thClassName),
    tdClassName: cn(column.align === 'end' && 'text-end', column.tdClassName),
    hideBelow: column.hideBelow,
    defaultHidden: column.defaultHidden,
  };
  const base = {
    id: column.id,
    header: () => column.header,
    cell: (context: CellContext<DataTableFeatures, TData, unknown>) => {
      const cellContext: DataTableCellContext<TData> = {
        row: context.row,
        expanded: context.row.getIsExpanded(),
        toggleExpanded: () => context.row.toggleExpanded(),
      };
      return column.cell(context.row.original, cellContext);
    },
    meta,
  };
  if (!column.value) return { ...base, enableSorting: false };
  return {
    ...base,
    accessorFn: column.value,
    enableSorting: column.sortable === true,
    sortDescFirst: column.sortDescFirst ?? false,
    sortUndefined: 'last' as const,
  };
}
