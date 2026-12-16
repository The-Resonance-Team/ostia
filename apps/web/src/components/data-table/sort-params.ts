import type { SortingState } from '@tanstack/react-table';

/**
 * Reads a single-column sort from the URL's `sort`/`dir` params. Unknown
 * column ids fall back to the initial sort instead of corrupting the table.
 */
export function parseSorting(
  params: URLSearchParams,
  options: {
    initial: SortingState;
    allowed?: readonly string[];
    descFirst?: readonly string[];
  },
): SortingState {
  const id = params.get('sort');
  if (!id || (options.allowed && !options.allowed.includes(id))) return options.initial;
  const dir = params.get('dir');
  const desc = dir === 'desc' || (dir !== 'asc' && (options.descFirst?.includes(id) ?? false));
  return [{ id, desc }];
}

/** The URL patch for the current sort. Clearing the sort removes both keys. */
export function sortingParams(sorting: SortingState): { sort?: string; dir?: string } {
  const [first] = sorting;
  return first ? { sort: first.id, dir: first.desc ? 'desc' : 'asc' } : {};
}
