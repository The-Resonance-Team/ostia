import type { AdapterSurface, QuotaWindow, ScopeReason } from '@ostia/contracts';
import type { Capability, QuotaReport } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';
import { percentLabel, quotaState, type QuotaState } from '@/lib/operations-display';

/** The status filter's choices: the four summary buckets. */
export const QUOTA_STATUSES = ['available', 'low', 'exhausted', 'unknown'] as const;
export type QuotaStatus = (typeof QUOTA_STATUSES)[number];
export type QuotaFilters = {
  capability: Capability | 'all';
  provider: string | 'all';
  status: QuotaStatus | 'all';
};

export type QuotaRow = {
  key: string;
  provider: AdapterSurface['provider'];
  /** null when no Account is configured for this Provider and Capability. */
  account: string | null;
  capability: Capability;
  report?: QuotaReport;
  /** The API reason when there is no Account to attach a report to. */
  reason?: ScopeReason;
  state: QuotaState;
};

export type QuotaSummary = Record<QuotaStatus, number>;

export function parseQuotaFilters(
  params: URLSearchParams,
  options: { providers: readonly string[]; capabilities: readonly Capability[] },
): QuotaFilters {
  const capability = params.get('capability');
  const provider = params.get('provider');
  const status = params.get('status');
  return {
    capability: options.capabilities.find((value) => value === capability) ?? 'all',
    provider: options.providers.find((value) => value === provider) ?? 'all',
    status: QUOTA_STATUSES.find((value) => value === status) ?? 'all',
  };
}

/**
 * One row per configured Account and Capability. The credential store always
 * exposes an implicit 'default' Account, so a surface that is not configured
 * becomes one honest "No account" row instead of a fabricated Account.
 */
export function quotaRows(
  surfaces: readonly AdapterSurface[],
  reports: readonly QuotaReport[],
): QuotaRow[] {
  const scopes = new Map<string, AdapterSurface[]>();
  for (const surface of surfaces) {
    const key = `${surface.provider}:${surface.capability}`;
    const group = scopes.get(key);
    if (group) group.push(surface);
    else scopes.set(key, [surface]);
  }
  return [...scopes.values()].flatMap((group): QuotaRow[] => {
    const { provider, capability } = group[0]!;
    const reported = reports.filter(
      (report) => report.provider === provider && report.capability === capability,
    );
    const configured = group.filter((surface) => surface.configured);
    if (configured.length === 0) {
      // Keep the API's reason for the placeholder; never invent one, and never
      // attach another Account's report to a row that has no Account.
      const source = reported.find(({ account }) => account === group[0]!.account) ?? reported[0];
      return [
        {
          key: `${provider}:no-account:${capability}`,
          provider,
          account: null,
          capability,
          reason: source?.reason,
          state: 'unknown' as const,
        },
      ];
    }
    return configured.map((surface) => {
      const report = reported.find(({ account }) => account === surface.account);
      return {
        key: `${provider}:${surface.account}:${capability}`,
        provider,
        account: surface.account,
        capability,
        report,
        // No report at all is unknown, not a distinct fifth bucket.
        state: report ? quotaState(report) : ('unknown' as const),
      };
    });
  });
}

export function filterQuotaRows(rows: readonly QuotaRow[], filters: QuotaFilters): QuotaRow[] {
  return rows.filter(
    (row) =>
      (filters.capability === 'all' || row.capability === filters.capability) &&
      (filters.provider === 'all' || row.provider === filters.provider) &&
      (filters.status === 'all' || row.state === filters.status),
  );
}

/** Worst first: the status sort and the group order share this rank. */
export const QUOTA_STATE_RANK: Record<QuotaState, number> = {
  exhausted: 0,
  low: 1,
  available: 2,
  unknown: 3,
  missing: 3,
};

/** Exhausted, then Low, then Available by lowest headroom; Unknown last. */
export function sortQuotaRows(rows: readonly QuotaRow[]): QuotaRow[] {
  return rows.toSorted(
    (first, second) =>
      QUOTA_STATE_RANK[first.state] - QUOTA_STATE_RANK[second.state] ||
      (first.report?.headroomPercent ?? -1) - (second.report?.headroomPercent ?? -1) ||
      first.provider.localeCompare(second.provider) ||
      (first.account ?? '').localeCompare(second.account ?? '') ||
      first.capability.localeCompare(second.capability),
  );
}

export type QuotaBucket = 'attention' | 'available' | 'unknown';

export const QUOTA_BUCKET_LABELS: Record<QuotaBucket, string> = {
  attention: 'Needs attention',
  available: 'Available',
  unknown: 'Unknown',
};

/** The group a row reads in; Unknown also covers a state with no measurement. */
export function quotaBucket(row: Pick<QuotaRow, 'state'>): QuotaBucket {
  if (row.state === 'exhausted' || row.state === 'low') return 'attention';
  if (row.state === 'available') return 'available';
  return 'unknown';
}

export function quotaSummary(rows: readonly QuotaRow[]): QuotaSummary {
  const summary: QuotaSummary = { available: 0, low: 0, exhausted: 0, unknown: 0 };
  for (const { state } of rows) {
    if (state === 'unknown' || state === 'missing') summary.unknown++;
    else summary[state]++;
  }
  return summary;
}

export function accountLabel(row: Pick<QuotaRow, 'account'>): string {
  return row.account ?? 'No account';
}

export function historyHref(row: Pick<QuotaRow, 'provider' | 'account' | 'capability'>): string {
  return scopedHref('/analytics/history', {
    provider: row.provider,
    account: row.account,
    capability: row.capability,
  });
}

const windowLabels: Record<QuotaWindow['kind'], string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
  rolling: 'Rolling',
  lifetime: 'Lifetime',
};

export type PeriodLine = { key: string; label: string; endsAt: string | null };

export type QuotaWindowLine = PeriodLine & {
  /** One entry per distinct metric measured in this window. */
  metrics: {
    key: string;
    metric: string;
    unit: string;
    remaining: number;
    limit: number;
    percent: number | null;
  }[];
};

/** Every window the API measured, each with its own quota lines. */
export function windowLines(report?: QuotaReport): QuotaWindowLine[] {
  const windows = new Map<string, QuotaWindowLine>();
  for (const { metric, unit, limit, remaining: remainingUsage, window } of report?.measurement
    ?.metrics ?? []) {
    const key = `${window.kind}:${window.endsAt ?? ''}`;
    let line = windows.get(key);
    if (!line) {
      line = { key, label: windowLabels[window.kind], endsAt: window.endsAt, metrics: [] };
      windows.set(key, line);
    }
    const metricKey = `${metric}:${unit}`;
    if (line.metrics.some((item) => item.key === metricKey)) continue;
    line.metrics.push({
      key: metricKey,
      metric,
      unit,
      remaining: remainingUsage,
      limit,
      percent: limit > 0 ? Math.min(Math.max((remainingUsage / limit) * 100, 0), 100) : null,
    });
  }
  return [...windows.values()];
}

/** The real windows the API measured, one line per distinct window. */
export function periodLines(report?: QuotaReport): PeriodLine[] {
  return windowLines(report).map(({ key, label, endsAt }) => ({ key, label, endsAt }));
}

export function rowUnknown(row: Pick<QuotaRow, 'state'>): boolean {
  return row.state === 'unknown' || row.state === 'missing';
}

export function rowReason(row: Pick<QuotaRow, 'report' | 'reason'>): ScopeReason | undefined {
  return row.report?.reason ?? row.reason;
}

export function usedLimit(report?: QuotaReport): string {
  return report?.usage
    ? `${report.usage.used.toLocaleString()} / ${report.usage.limit.toLocaleString()}`
    : '—';
}

export function remaining(report?: QuotaReport): string {
  if (!report?.usage || report.headroomPercent === null) return '—';
  return `${report.usage.remaining.toLocaleString()} · ${percentLabel(report.headroomPercent)}`;
}

export function lastMeasured(report?: QuotaReport): string {
  const observedAt = report?.measurement?.observedAt;
  return observedAt ? new Date(observedAt).toLocaleString() : 'Never';
}
