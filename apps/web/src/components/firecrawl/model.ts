import type { InventoryReport } from '@ostia/contracts';

export type CreditState = 'measured' | 'unmeasured' | 'unavailable';

/** The credit judgement: measured only when the inventory reported a number. */
export function creditState(report: InventoryReport | undefined): CreditState {
  if (report === undefined) return 'unavailable';
  return typeof report.headroom === 'number' ? 'measured' : 'unmeasured';
}

/** One line for the team credits, never a fake number. */
export function creditLabel(report: InventoryReport | undefined): string {
  if (report === undefined) return 'Credits unavailable';
  if (typeof report.headroom !== 'number') return 'Credits unverified for this team';
  return `${report.headroom}% of team credits left`;
}

/** A measured headroom maps to the quota tones; anything else is unknown. */
export function creditTone(
  report: InventoryReport | undefined,
): 'ok' | 'low' | 'exhausted' | 'unknown' {
  if (report === undefined || typeof report.headroom !== 'number') return 'unknown';
  if (report.headroom <= 0) return 'exhausted';
  if (report.headroom < 20) return 'low';
  return 'ok';
}

/** The metadata pairs of one inventory resource, in display order. */
export function resourceMetadata(
  resource: InventoryReport['resources'][number] | undefined,
): [string, string][] {
  if (resource?.metadata === undefined) return [];
  return Object.entries(resource.metadata).map(([key, value]) => [key, String(value)]);
}
