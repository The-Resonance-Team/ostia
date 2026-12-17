import type { AnalyticsReport } from '@ostia/contracts';
import type { ChartSeries } from './headroom-plot';

export type MetricOption = { value: string; label: string; unit: string };

/** One chart line per metric, window and unit: a different unit is a different chart. */
export function metricKey(row: { metric: string; unit: string; window: { kind: string } }): string {
  return `${row.metric}/${row.window.kind}/${row.unit}`;
}

/** Every metric in the report, keyed by metric, window and unit. */
export function metricOptions(report: AnalyticsReport): MetricOption[] {
  const seen = new Map<string, MetricOption>();
  for (const { samples } of report.series)
    for (const { measurement } of samples)
      for (const row of measurement?.metrics ?? []) {
        const value = metricKey(row);
        if (!seen.has(value))
          seen.set(value, {
            value,
            label: `${row.metric.replaceAll('-', ' ')} · ${row.window.kind} · ${row.unit}`,
            unit: row.unit,
          });
      }
  return [...seen.values()];
}

/**
 * The lines the headroom plot draws: all measured scopes, or the scopes that
 * carry the selected metric with headroom recomputed from that metric alone.
 */
export function chartSeries(report: AnalyticsReport, selectedMetric: string): ChartSeries[] {
  if (selectedMetric === 'all')
    return report.series
      .filter(({ samples }) => samples.length)
      .map(({ scope, samples }) => ({ scope, samples, label: scope.capability }));
  return report.series.flatMap(({ scope, samples }) => {
    const points = samples.flatMap((sample) => {
      const row = sample.measurement?.metrics.find(
        (metric) => metricKey(metric) === selectedMetric,
      );
      return row && row.limit > 0
        ? [{ ...sample, headroomPercent: (row.remaining / row.limit) * 100 }]
        : [];
    });
    return points.length ? [{ scope, samples: points, label: scope.capability }] : [];
  });
}
