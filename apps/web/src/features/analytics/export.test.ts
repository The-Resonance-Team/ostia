import { describe, expect, test } from 'bun:test';
import { analyticsCsv, analyticsJson, exportFilename, redactForExport, REDACTED } from './export';
import { partialReport } from '../../../e2e/analytics.reports';

describe('analytics export', () => {
  test('masks secret-named keys at any depth', () => {
    expect(
      redactForExport({
        provider: 'resend',
        apiKey: 'abc',
        nested: { authorization: 'x', note: 'ok' },
      }),
    ).toEqual({
      provider: 'resend',
      apiKey: REDACTED,
      nested: { authorization: REDACTED, note: 'ok' },
    });
  });

  test('masks an authorization scheme inside a message', () => {
    expect(redactForExport('upstream said Bearer abcdefgh12345678')).toBe(
      `upstream said Bearer ${REDACTED}`,
    );
  });

  test('keeps ordinary values untouched', () => {
    const report = partialReport();
    expect(redactForExport(report)).toEqual(report);
  });

  test('JSON export wraps the redacted report', () => {
    const parsed = JSON.parse(analyticsJson(partialReport())) as { report: { series: unknown[] } };
    expect(parsed.report.series.length).toBeGreaterThan(0);
  });

  test('CSV has a header and one row per scope', () => {
    const report = partialReport();
    const lines = analyticsCsv(report).split('\n');
    expect(lines[0]).toContain('provider,account,capability,status,reason');
    expect(lines).toHaveLength(report.series.length + 1);
  });

  test('the filename names the range and the format', () => {
    expect(exportFilename(partialReport(), 'csv')).toMatch(
      /^analytics-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });
});
