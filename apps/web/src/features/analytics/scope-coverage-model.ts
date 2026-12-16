import type { AnalyticsReport } from '@ostia/contracts';
import type { GroupBy } from './toolbar';

export type AnalyticsSeries = AnalyticsReport['series'][number];
export type SortKey = 'status' | 'headroom' | 'used' | 'last-measured';
export type SortDirection = 'asc' | 'desc';

/** Worst first: the default order and the Status sort share this rank. */
export const statusRank = { blocked: 0, unmeasured: 1, ready: 2 } as const;

/** The id a row groups under for the current grouping mode. */
export function groupKey(row: AnalyticsSeries, group: GroupBy): string {
  return group === 'service' ? row.scope.capability : row.scope.provider;
}

/** Rows ordered by their group, so the table creates group rows in that order. */
export function orderByGroup(
  series: readonly AnalyticsSeries[],
  group: GroupBy,
): AnalyticsSeries[] {
  return [...series].toSorted((a, b) => groupKey(a, group).localeCompare(groupKey(b, group)));
}

export function rowKey({ scope }: AnalyticsSeries) {
  return JSON.stringify([scope.provider, scope.account, scope.capability]);
}

export function measuredAt({ coverage }: AnalyticsSeries) {
  return coverage.lastMeasuredAt ?? coverage.lastSampleAt;
}
