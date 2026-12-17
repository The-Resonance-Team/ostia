import type { AnalyticsReport } from '@ostia/contracts';

/**
 * Export of the current Analytics report, with secrets removed.
 *
 * The report itself carries no Credential values, but a Provider answer can
 * echo an upstream message or a field name that looks like one. Export is a
 * file an operator shares, so it is redacted structurally: a key that names a
 * secret loses its value, and a value that carries an authorization scheme is
 * masked. Account labels stay: they identify the scope, not a secret.
 */

const SECRET_KEY =
  /(token|secret|password|passwd|api[-_]?key|authorization|credential|private[-_]?key|session|cookie)/iu;

const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu;

export const REDACTED = '[redacted]';

/** A JSON-safe copy of one value with secret-named keys and auth schemes masked. */
export function redactForExport(value: unknown, key?: string): unknown {
  if (key !== undefined && SECRET_KEY.test(key)) return REDACTED;
  if (typeof value === 'string')
    return value.replace(BEARER, (_match, scheme: string) => `${scheme} ${REDACTED}`);
  if (Array.isArray(value)) return value.map((item) => redactForExport(item));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, redactForExport(item, name)]),
    );
  return value;
}

export type ExportFormat = 'json' | 'csv';

/** The report as a shareable JSON document, redacted. */
export function analyticsJson(report: AnalyticsReport): string {
  return JSON.stringify(
    { exportedAt: new Date().toISOString(), report: redactForExport(report) },
    null,
    2,
  );
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * One row per scope: the same fields the table shows, so a spreadsheet can
 * filter by status and reason. Headroom is a percentage, never a raw secret.
 */
export function analyticsCsv(report: AnalyticsReport): string {
  const header = [
    'provider',
    'account',
    'capability',
    'status',
    'reason',
    'headroom_percent',
    'used',
    'limit',
    'unit',
    'last_measured_at',
    'samples_in_range',
  ];
  const rows = report.series.map(({ scope, coverage, samples }) => {
    const metric = scope.measurement?.metrics[0];
    return [
      scope.provider,
      scope.account,
      scope.capability,
      coverage.status,
      coverage.reason,
      scope.headroomPercent === null ? '' : scope.headroomPercent,
      scope.usage?.used ?? '',
      scope.usage?.limit ?? '',
      metric?.unit ?? '',
      coverage.lastMeasuredAt ?? '',
      samples.length,
    ];
  });
  return [header, ...rows]
    .map((row) => row.map((cell) => csvCell(redactForExport(cell))).join(','))
    .join('\n');
}

export function analyticsExport(report: AnalyticsReport, format: ExportFormat): string {
  return format === 'csv' ? analyticsCsv(report) : analyticsJson(report);
}

/** The download file name for one range and format. */
export function exportFilename(report: AnalyticsReport, format: ExportFormat): string {
  const day = (value: string) => value.slice(0, 10);
  return `analytics-${day(report.from)}-${day(report.to)}.${format}`;
}
