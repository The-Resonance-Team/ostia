import { describe, expect, test } from 'bun:test';
import type { AnalyticsReport } from '@ostia/contracts';
import { chartSeries, metricKey, metricOptions } from './metric-series';
import { partialReport } from '../../../e2e/analytics.reports';

/** The ported fixtures carry headroom only; add one measured metric. */
function withMetric(report: AnalyticsReport): AnalyticsReport {
  const [first, ...rest] = report.series;
  const sample = first!.samples[0]!;
  return {
    ...report,
    series: [
      {
        ...first!,
        samples: [
          {
            ...sample,
            measurement: {
              source: 'provider-api',
              observedAt: sample.observedAt,
              expiresAt: '2026-12-16T09:00:00.000Z',
              resetsAt: '2026-12-16T00:00:00.000Z',
              metrics: [
                {
                  metric: 'requests',
                  unit: 'requests',
                  limit: 100,
                  used: 10,
                  remaining: 90,
                  selfUsed: 0,
                  window: { kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' },
                },
              ],
            },
          },
        ],
      },
      ...rest,
    ],
  };
}

describe('metric series', () => {
  test('a unit is part of the metric identity', () => {
    expect(metricKey({ metric: 'requests', unit: 'requests', window: { kind: 'day' } })).toBe(
      'requests/day/requests',
    );
    expect(metricKey({ metric: 'requests', unit: 'credits', window: { kind: 'day' } })).not.toBe(
      metricKey({ metric: 'requests', unit: 'requests', window: { kind: 'day' } }),
    );
  });

  test('options keep one entry per metric, window and unit', () => {
    const options = metricOptions(withMetric(partialReport()));
    expect(options).toHaveLength(1);
    expect(options[0]!.label).toBe('requests · day · requests');
  });

  test('the selected metric only draws scopes that carry it', () => {
    const report = withMetric(partialReport());
    expect(chartSeries(report, metricOptions(report)[0]!.value)).toHaveLength(1);
    expect(chartSeries(report, 'all').length).toBeGreaterThan(0);
  });
});
