import type { AnalyticsCollector, AnalyticsReport, AnalyticsSummary } from '@ostia/contracts';

/**
 * Export of the read model's Analytics answer, with secrets removed.
 *
 * The read model carries no Credential values, but a Provider can echo an
 * upstream message or a field name that looks like one. Export is a file an
 * operator shares, so it is redacted structurally: a key that names a secret
 * loses its value, and a value that carries an authorization scheme is masked.
 * Account labels stay: they identify the scope, not a secret.
 */

const SECRET_KEY =
  /(token|secret|password|passwd|api[-_]?key|authorization|credential|private[-_]?key|session|cookie)/iu;

const AUTH_SCHEME = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu;

export const REDACTED = '[redacted]';

/** A JSON-safe copy of one value with secret-named keys and auth schemes masked. */
export function redactForExport(value: unknown, key?: string): unknown {
  if (key !== undefined && SECRET_KEY.test(key)) return REDACTED;
  if (typeof value === 'string')
    return value.replace(AUTH_SCHEME, (_match, scheme: string) => `${scheme} ${REDACTED}`);
  if (Array.isArray(value)) return value.map((item) => redactForExport(item));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, redactForExport(item, name)]),
    );
  return value;
}

export type ExportFormat = 'json' | 'csv';

export type DriftEntry = { scope: string; metric: string; drift: number; at: string };

export type AnalyticsExportDocument = {
  exportedAt: string;
  from: string;
  to: string;
  collector: AnalyticsCollector | null;
  summary: AnalyticsSummary;
  series: {
    provider: string;
    account: string;
    capability: string;
    status: string;
    reason: string;
    headroomPercent: number | null;
    used: number | null;
    limit: number | null;
    unit: string | null;
    lastMeasuredAt: string | null;
    samplesInRange: number;
  }[];
  drift: DriftEntry[];
};

/** The report as one redacted document; the CSV and JSON export share it. */
export function exportDocument(
  report: AnalyticsReport,
  drift: readonly DriftEntry[],
): AnalyticsExportDocument {
  return {
    exportedAt: new Date().toISOString(),
    from: report.from,
    to: report.to,
    collector: report.collector,
    summary: report.summary,
    series: report.series.map(({ scope, coverage, samples }) => ({
      provider: scope.provider,
      account: scope.account,
      capability: scope.capability,
      status: coverage.status,
      reason: coverage.reason,
      headroomPercent: scope.headroomPercent,
      used: scope.usage?.used ?? null,
      limit: scope.usage?.limit ?? null,
      unit: scope.measurement?.metrics[0]?.unit ?? null,
      lastMeasuredAt: coverage.lastMeasuredAt,
      samplesInRange: samples.length,
    })),
    drift: [...drift],
  };
}

export function analyticsJson(document: AnalyticsExportDocument): string {
  return JSON.stringify(redactForExport(document), null, 2);
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * One section per fact: quota rows keep the same fields the screen shows, and
 * drift rows carry the Provider-vs-counter difference that reconciliation
 * recorded. A spreadsheet filters on `section`.
 */
export function analyticsCsv(document: AnalyticsExportDocument): string {
  const header = [
    'section',
    'provider',
    'account',
    'capability',
    'status',
    'reason',
    'unit',
    'headroom_percent',
    'used',
    'limit',
    'last_measured_at',
    'samples_in_range',
    'metric',
    'drift',
    'at',
  ];
  const quota = document.series.map((row) => [
    'quota',
    row.provider,
    row.account,
    row.capability,
    row.status,
    row.reason,
    row.unit,
    row.headroomPercent,
    row.used,
    row.limit,
    row.lastMeasuredAt,
    row.samplesInRange,
    '',
    '',
    '',
  ]);
  const drift = document.drift.map((row) => [
    'drift',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    row.metric,
    row.drift,
    row.at,
  ]);
  return [header, ...quota, ...drift]
    .map((row) => row.map((cell) => csvCell(redactForExport(cell))).join(','))
    .join('\n');
}

export function analyticsExport(document: AnalyticsExportDocument, format: ExportFormat): string {
  return format === 'csv' ? analyticsCsv(document) : analyticsJson(document);
}

/** The download file name for one range and format. */
export function exportFilename(report: AnalyticsReport, format: ExportFormat): string {
  const day = (value: string) => value.slice(0, 10);
  return `analytics-${day(report.from)}-${day(report.to)}.${format}`;
}
