import { describe, expect, test } from 'bun:test';
import type { AnalyticsReport } from '@ostia/contracts';
import {
  analyticsCsv,
  analyticsExport,
  analyticsJson,
  exportDocument,
  exportFilename,
  redactForExport,
  REDACTED,
} from './export';

function report(): AnalyticsReport {
  return {
    from: '2026-12-08T00:00:00.000Z',
    to: '2026-12-15T00:00:00.000Z',
    collector: {
      lastAttemptAt: '2026-12-15T00:00:00.000Z',
      lastSuccessAt: '2026-12-15T00:00:00.000Z',
      lastErrorAt: null,
      lastError: null,
    },
    summary: { ready: 1, blocked: 0, unmeasured: 0, measured: 1, total: 1 },
    chartReason: null,
    series: [
      {
        scope: {
          provider: 'resend',
          account: 'default',
          capability: 'notifications',
          headroomPercent: 80,
          usage: { limit: 100, used: 20, remaining: 80 },
          headroom: 0.8,
          unknown: false,
          measurement: {
            source: 'provider-api',
            observedAt: '2026-12-15T00:00:00.000Z',
            expiresAt: '2026-12-15T01:00:00.000Z',
            resetsAt: '2027-01-01T00:00:00.000Z',
            metrics: [
              {
                metric: 'emails',
                unit: 'emails',
                limit: 100,
                used: 20,
                remaining: 80,
                selfUsed: 0,
                window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
              },
            ],
          },
        },
        samples: [],
        coverage: {
          configured: true,
          status: 'ready',
          reason: 'ready',
          lastMeasuredAt: '2026-12-15T00:00:00.000Z',
          lastSampleAt: null,
          samplesInRange: 0,
          eligibility: [{ operation: 'act', eligible: true, reason: 'ready' }],
          freshness: 'fresh',
        },
      },
    ],
  };
}

describe('analytics export', () => {
  test('secret-named keys and auth schemes are masked at any depth', () => {
    expect(
      redactForExport({ apiKey: 'x', nested: { message: 'Bearer abcdefgh12345678', note: 'ok' } }),
    ).toEqual({ apiKey: REDACTED, nested: { message: `Bearer ${REDACTED}`, note: 'ok' } });
  });

  test('the document carries the range, the collector and one row per scope', () => {
    const document = exportDocument(report(), [
      {
        scope: 'resend:notifications:default',
        metric: 'emails',
        drift: 3,
        at: '2026-12-15T00:00:00.000Z',
      },
    ]);
    expect(document.from).toBe('2026-12-08T00:00:00.000Z');
    expect(document.collector?.lastSuccessAt).toBe('2026-12-15T00:00:00.000Z');
    expect(document.series).toHaveLength(1);
    expect(document.drift).toHaveLength(1);
  });

  test('JSON and CSV carry the same rows', () => {
    const document = exportDocument(report(), []);
    const parsed = JSON.parse(analyticsJson(document)) as { series: unknown[] };
    expect(parsed.series).toHaveLength(1);
    const lines = analyticsCsv(document).split('\n');
    expect(lines[0]).toContain('section,provider,account,capability');
    expect(lines[1]).toContain('quota,resend,default,notifications,ready,ready,emails');
    expect(analyticsExport(document, 'csv')).toBe(analyticsCsv(document));
  });

  test('the file name names the range and the format', () => {
    expect(exportFilename(report(), 'csv')).toBe('analytics-2026-12-08-2026-12-15.csv');
  });
});
