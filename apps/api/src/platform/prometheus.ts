import type { TelemetryRecord } from './telemetry';

/** The counter and record view Telemetry.snapshot returns. */
export type TelemetrySnapshot = {
  counters: Record<string, number>;
  recent: TelemetryRecord[];
};

/** The fields of the running build that a scrape must be able to distinguish. */
export type MetricsIdentity = {
  version: string;
  sha: string;
  environment: string;
};

const HTTP_REQUESTS = 'http.requests';
const HTTP_RESPONSE_PREFIX = 'http.responses.';

function escapeLabel(value: string): string {
  return value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"').replace(/\n/gu, '\\n');
}

function labels(pairs: Record<string, string>): string {
  const entries = Object.entries(pairs);
  if (entries.length === 0) return '';
  return '{' + entries.map(([key, value]) => key + '="' + escapeLabel(value) + '"').join(',') + '}';
}

function sample(name: string, value: number, pairs: Record<string, string> = {}): string {
  return name + labels(pairs) + ' ' + value;
}

/**
 * Renders the in-process counters as Prometheus text exposition.
 *
 * This is the metric contract the dashboards and alert rules read:
 * `http.requests` becomes the request counter, `http.responses.<status>` the
 * per-status counter, and every other counter stays addressable by its dotted
 * name. Every sample carries the environment label so one scrape target is
 * never mistaken for another; the request-id correlation is in the JSON log
 * lines, not in a metric label (a metric per request id would be unbounded).
 */
export function renderPrometheus(snapshot: TelemetrySnapshot, identity: MetricsIdentity): string {
  const environment = { environment: identity.environment };
  const counters = Object.entries(snapshot.counters).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const lines: string[] = [
    '# HELP ostia_build_info The running Ostia build.',
    '# TYPE ostia_build_info gauge',
    sample('ostia_build_info', 1, {
      ...environment,
      version: identity.version,
      sha: identity.sha,
    }),
    '# HELP ostia_http_requests_total HTTP requests answered by this process.',
    '# TYPE ostia_http_requests_total counter',
  ];
  for (const [name, value] of counters) {
    if (name === HTTP_REQUESTS) lines.push(sample('ostia_http_requests_total', value, environment));
  }
  lines.push(
    '# HELP ostia_http_responses_total HTTP responses by status code.',
    '# TYPE ostia_http_responses_total counter',
  );
  for (const [name, value] of counters) {
    if (!name.startsWith(HTTP_RESPONSE_PREFIX)) continue;
    const status = name.slice(HTTP_RESPONSE_PREFIX.length);
    lines.push(sample('ostia_http_responses_total', value, { ...environment, status }));
  }
  const named = counters.filter(
    ([name]) => name !== HTTP_REQUESTS && !name.startsWith(HTTP_RESPONSE_PREFIX),
  );
  if (named.length > 0) {
    lines.push(
      '# HELP ostia_counter_total Other in-process counters, by dotted name.',
      '# TYPE ostia_counter_total counter',
    );
    for (const [name, value] of named) {
      lines.push(sample('ostia_counter_total', value, { ...environment, name }));
    }
  }
  return lines.join('\n') + '\n';
}
