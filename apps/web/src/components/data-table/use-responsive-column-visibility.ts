'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { ColumnVisibilityState, RowData } from '@tanstack/react-table';
import type { Breakpoint, DataTableColumn } from './types';

const BREAKPOINT_PX: Record<Breakpoint, number> = { sm: 640, md: 768, lg: 1024, xl: 1280 };

function useMinWidth(breakpoint: Breakpoint): boolean {
  const query = `(min-width: ${BREAKPOINT_PX[breakpoint]}px)`;
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    // Render the column on the server and during hydration; hide it after mount.
    () => true,
  );
}

/**
 * Column visibility state driven by the viewport: a column with `hideBelow`
 * disappears under that breakpoint, and `defaultHidden` columns (grouping
 * accessors) never render.
 */
export function useResponsiveColumnVisibility<TData extends RowData>(
  columns: readonly DataTableColumn<TData>[],
  hiddenColumnId?: string,
): ColumnVisibilityState {
  const sm = useMinWidth('sm');
  const md = useMinWidth('md');
  const lg = useMinWidth('lg');
  const xl = useMinWidth('xl');
  return useMemo(() => {
    const matches: Record<Breakpoint, boolean> = { sm, md, lg, xl };
    const state: ColumnVisibilityState = {};
    if (hiddenColumnId) state[hiddenColumnId] = false;
    for (const column of columns) {
      if (column.defaultHidden) state[column.id] = false;
      else if (column.hideBelow && !matches[column.hideBelow]) state[column.id] = false;
    }
    return state;
  }, [columns, hiddenColumnId, sm, md, lg, xl]);
}
