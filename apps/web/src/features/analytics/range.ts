export const ANALYTICS_RANGES = ['24h', '7d', '30d', 'custom'] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export const rangeLabels: Record<AnalyticsRange, string> = {
  '24h': '24h',
  '7d': '7d',
  '30d': '30d',
  custom: 'Custom',
};

export type RangeSelection = {
  range: AnalyticsRange;
  from?: string;
  to?: string;
};

/** Reads the range from the URL; an unknown value falls back to 7 days. */
export function parseRange(params: URLSearchParams): RangeSelection {
  const value = params.get('range');
  const range = ANALYTICS_RANGES.find((item) => item === value) ?? '7d';
  return range === 'custom'
    ? { range, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined }
    : { range };
}

/**
 * The API window for a selection. Presets are relative to now; a custom range
 * uses UTC day boundaries because the inputs are date-only.
 */
export function rangeWindow(
  selection: RangeSelection,
  now = new Date(),
): { from: string; to: string } {
  if (selection.range === 'custom' && selection.from && selection.to) {
    const from = `${selection.from}T00:00:00.000Z`;
    const to = `${selection.to}T23:59:59.999Z`;
    if (Date.parse(from) <= Date.parse(to)) return { from, to };
  }
  const hours = selection.range === '24h' ? 24 : selection.range === '30d' ? 720 : 168;
  return {
    from: new Date(now.getTime() - hours * 3_600_000).toISOString(),
    to: now.toISOString(),
  };
}

/** The from/to dates to put in the URL when the operator picks Custom. */
export function defaultCustomDates(now = new Date()): { from: string; to: string } {
  return {
    from: new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

export function dateInput(value: string | undefined): string {
  return value?.slice(0, 10) ?? '';
}

function shortDay(value: string) {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** A one-line range for the top bar; the chart keeps the full timestamps. */
export function compactRangeLabel(range: AnalyticsRange, from: string, to: string): string {
  return `${rangeLabels[range]} · ${shortDay(from)} – ${shortDay(to)}`;
}
