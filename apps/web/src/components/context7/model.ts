import type { InventoryReport, QuotaReport } from '@ostia/contracts';

/** Teamspace names from the Context7 inventory, in provider order. */
export function teamspaceNames(report: InventoryReport | undefined): string[] {
  return (report?.resources ?? []).map((resource) => resource.name ?? resource.id);
}

/** Role and owner plan of one teamspace, as display pairs. */
export function teamspaceMetadata(report: InventoryReport | undefined): [string, string][][] {
  return (report?.resources ?? []).map((resource) =>
    Object.entries(resource.metadata ?? {}).map(([key, value]) => [key, String(value)]),
  );
}

export type UsageState = 'ready' | 'low' | 'exhausted' | 'unmeasured' | 'unavailable';

/** The quota judgement for one Context7 Account. */
export function usageState(report: QuotaReport | undefined): UsageState {
  if (report === undefined) return 'unavailable';
  if (report.headroomPercent === null || report.unknown) return 'unmeasured';
  if (report.headroomPercent <= 0) return 'exhausted';
  if (report.headroomPercent < 20) return 'low';
  return 'ready';
}

/** One line for the monthly requests, never a fake number. */
export function usageLabel(report: QuotaReport | undefined): string {
  if (report === undefined) return 'Allowance unavailable';
  if (report.headroomPercent === null || report.unknown)
    return report.reason ?? 'Allowance unverified';
  return `${report.headroomPercent}% of monthly requests left`;
}

/** The earliest window end among the measured metrics, or null. */
export function windowLabel(report: QuotaReport | undefined): string | null {
  const metrics = report?.measurement?.metrics ?? [];
  const ends = metrics
    .map(({ window }) => ('endsAt' in window && window.endsAt ? Date.parse(window.endsAt) : NaN))
    .filter((value) => Number.isFinite(value));
  if (ends.length === 0) return null;
  return new Date(Math.min(...ends)).toISOString();
}

/**
 * The teamspace ledger statement.
 *
 * A Context7 allowance belongs to the verified teamspace, so every credential
 * that resolves to it shares one ledger; separate pools need separate
 * verified entitlements.
 */
export function ledgerNote(teamspaces: readonly string[]): string {
  if (teamspaces.length === 0) return 'No verified teamspace yet; the allowance is unmeasured.';
  if (teamspaces.length === 1)
    return `Every credential in ${teamspaces[0]} shares one allowance ledger.`;
  return `${teamspaces.length} teamspaces are separate entitlements, each with its own ledger.`;
}
