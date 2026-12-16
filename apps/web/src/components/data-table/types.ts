import type { ReactNode } from 'react';
import type { Row, RowData } from '@tanstack/react-table';
import type { DataTableFeatures } from './features';

/** Tailwind's default min-width breakpoints, used to hide low-priority columns. */
export type Breakpoint = 'sm' | 'md' | 'lg' | 'xl';

/** Metadata read by the shared table when it renders a column. */
export type DataTableColumnMeta = {
  className?: string;
  thClassName?: string;
  tdClassName?: string;
  /** Hide the column below this breakpoint. Managed through column visibility. */
  hideBelow?: Breakpoint;
  /** Kept in the table (for grouping) but never rendered. */
  defaultHidden?: boolean;
};

export type DataTableCellContext<TData extends RowData> = {
  row: Row<DataTableFeatures, TData>;
  expanded: boolean;
  toggleExpanded: () => void;
};

/** One column of a DataTable, described by what it renders and how it sorts. */
export type DataTableColumn<TData extends RowData> = {
  id: string;
  header: ReactNode;
  cell: (row: TData, context: DataTableCellContext<TData>) => ReactNode;
  /** Accessor used by sorting and grouping. Required for a sortable column. */
  value?: (row: TData) => unknown;
  sortable?: boolean;
  /** First click sorts descending, for example on a timestamp column. */
  sortDescFirst?: boolean;
  align?: 'start' | 'end';
  className?: string;
  thClassName?: string;
  tdClassName?: string;
  hideBelow?: Breakpoint;
  defaultHidden?: boolean;
};

export type DataTableGroupHeaderContext<TData extends RowData> = {
  row: Row<DataTableFeatures, TData>;
  rows: TData[];
  collapsed: boolean;
  toggleExpanded: () => void;
};
