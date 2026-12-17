import type {
  UpstashBandwidthReport,
  UpstashInventoryReport,
  UpstashServiceState,
} from '@ostia/contracts';

/** Format a byte count with the same binary units the quota views use. */
export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'unmeasured';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Math.round(value * 10) / 10} ${units[unit]}`;
}

/** The bandwidth judgement: measured only when every counter was read. */
export function bandwidthState(
  report: UpstashBandwidthReport | undefined,
): 'measured' | 'unmeasured' | 'unavailable' {
  if (report === undefined) return 'unavailable';
  return report.measured ? 'measured' : 'unmeasured';
}

export function bandwidthLabel(report: UpstashBandwidthReport | undefined): string {
  if (report === undefined) return 'Bandwidth unavailable';
  if (!report.measured) return report.reason ?? 'Bandwidth is unverified';
  return `${formatBytes(report.usedBytes)} of ${formatBytes(report.limitBytes)} used`;
}

/** A measured headroom maps to the quota tones; anything else is unknown. */
export function bandwidthTone(
  report: UpstashBandwidthReport | undefined,
): 'ok' | 'low' | 'exhausted' | 'unknown' {
  if (report === undefined || !report.measured || report.headroomPercent === null) return 'unknown';
  if (report.headroomPercent <= 0) return 'exhausted';
  if (report.headroomPercent < 20) return 'low';
  return 'ok';
}

/** Services that could not be read, with their reason. */
export function unavailableServices(
  report: UpstashInventoryReport | undefined,
): UpstashServiceState[] {
  return (report?.services ?? []).filter(({ state }) => state === 'unavailable');
}
