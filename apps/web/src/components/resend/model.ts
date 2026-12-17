import type { FlowCatalog, FlowDefinition, QuotaReport } from '@ostia/contracts';

/** One charged Resend window as the quota measurement reports it. */
export type EmailWindow = {
  readonly metric: string;
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  readonly windowEndsAt: string | null;
};

/** The daily and monthly windows, in measurement order. */
export function emailWindows(report: QuotaReport | undefined): EmailWindow[] {
  return (report?.measurement?.metrics ?? []).map((metric) => ({
    metric: metric.metric,
    limit: metric.limit,
    used: metric.used,
    remaining: metric.remaining,
    windowEndsAt: 'endsAt' in metric.window && metric.window.endsAt ? metric.window.endsAt : null,
  }));
}

export type EmailState = 'ready' | 'low' | 'exhausted' | 'unmeasured' | 'unavailable';

/** The quota judgement for the Resend Account. */
export function emailState(report: QuotaReport | undefined): EmailState {
  if (report === undefined) return 'unavailable';
  if (report.headroomPercent === null || report.unknown) return 'unmeasured';
  if (report.headroomPercent <= 0) return 'exhausted';
  if (report.headroomPercent < 20) return 'low';
  return 'ready';
}

/** One line for the email allowance, never a fake number. */
export function emailLabel(report: QuotaReport | undefined): string {
  if (report === undefined) return 'Email allowance unavailable';
  if (report.headroomPercent === null || report.unknown)
    return report.reason ?? 'Email allowance unverified';
  return `${report.headroomPercent}% of the email allowance left`;
}

/** The balanced email Flow from the catalog, when the catalog serves it. */
export function balancedEmailFlow(catalog: FlowCatalog | undefined): FlowDefinition | undefined {
  return catalog?.flows.find(({ id }) => id === 'resend.email.balanced-control');
}

/**
 * The balanced email Flow's gate line.
 *
 * It stays disabled until independent verified quota pools and equivalent
 * sender grants exist; the UI reports that state instead of offering it.
 */
export function gateLabel(flow: FlowDefinition | undefined): string {
  if (flow === undefined) return 'Balanced email Flow is not in this catalog.';
  if (flow.status === 'enabled') return 'Balanced email Flow is enabled.';
  return flow.reason ?? 'Balanced email Flow is disabled until its gate is met.';
}
