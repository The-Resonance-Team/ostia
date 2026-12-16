/** Query keys that belong to the History view; anything else is a Quotas filter. */
export const HISTORY_PARAMS = ['range', 'from', 'to', 'group', 'sort', 'dir'] as const;

export function quotasTarget(params: URLSearchParams): string {
  const query = params.toString();
  return query ? `/analytics/quotas?${query}` : '/analytics/quotas';
}

/**
 * /analytics has no content of its own: history-only query goes to History,
 * every other (quota filters, links from the Overview) to the default Quotas.
 */
export function analyticsTarget(params: URLSearchParams): string {
  const history = HISTORY_PARAMS.some((name) => params.has(name));
  const path = history ? '/analytics/history' : '/analytics/quotas';
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
