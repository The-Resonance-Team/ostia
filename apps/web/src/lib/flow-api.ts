import type { AnalyticsReport, ControlFlow, FlowCatalog, FlowRun } from '@ostia/contracts';
import { ControlApiError, request } from './control-api';

export type FlowRecord = ControlFlow;
export type { FlowRun } from '@ostia/contracts';

export async function fetchAnalytics(
  filters: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<AnalyticsReport> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  const report = await request<AnalyticsReport>(`/analytics?${query}`, { signal });
  if (!isAnalyticsReport(report)) {
    throw new ControlApiError(
      'The Control API returned an outdated analytics response. Restart or redeploy the Control API.',
    );
  }
  return report;
}

/**
 * A 200 answer can still be an older API build. Check the fields this page
 * reads so a version mismatch is an error state, not a render crash.
 */
function isAnalyticsReport(value: unknown): value is AnalyticsReport {
  if (typeof value !== 'object' || value === null) return false;
  const report = value as Partial<AnalyticsReport>;
  if (typeof report.from !== 'string' || typeof report.to !== 'string') return false;
  if (report.collector !== null && typeof report.collector !== 'object') return false;
  if (report.chartReason !== null && typeof report.chartReason !== 'string') return false;
  const summary = report.summary;
  if (typeof summary !== 'object' || summary === null) return false;
  if (typeof summary.total !== 'number' || typeof summary.ready !== 'number') return false;
  if (!Array.isArray(report.series)) return false;
  return report.series.every((row) => {
    if (typeof row !== 'object' || row === null) return false;
    const coverage = (row as { coverage?: unknown }).coverage;
    if (typeof coverage !== 'object' || coverage === null) return false;
    const entry = coverage as { status?: unknown; eligibility?: unknown };
    return typeof entry.status === 'string' && Array.isArray(entry.eligibility);
  });
}

export function fetchFlows(signal?: AbortSignal) {
  return request<FlowRecord[]>('/flows', { signal });
}

export function fetchFlowCatalog(signal?: AbortSignal) {
  return request<FlowCatalog>('/flows/catalog', { signal });
}

export function fetchFullFlowCatalog(signal?: AbortSignal) {
  return request<FlowCatalog>('/flows/catalog?view=all', { signal });
}

export function fetchFlow(id: string, signal?: AbortSignal) {
  return request<FlowRecord>(`/flows/${encodeURIComponent(id)}`, { signal });
}

export function fetchFlowRuns(id: string, signal?: AbortSignal) {
  return request<FlowRun[]>(`/flows/${encodeURIComponent(id)}/runs`, { signal });
}

export function flowMutation<T = FlowRecord>(path: string, body: unknown, idempotencyKey?: string) {
  return request<T>(`/flows${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : undefined,
  });
}
