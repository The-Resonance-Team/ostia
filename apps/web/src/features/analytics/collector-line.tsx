import type { AnalyticsCollector } from '@ostia/contracts';

/** When the collector last succeeded; stale reads say so instead of looking live. */
export function collectorFreshness(
  collector: AnalyticsCollector | null,
  now = Date.now(),
): { label: string; stale: boolean } {
  const success = collector?.lastSuccessAt;
  if (!collector || !success) return { label: 'Collector has not succeeded yet', stale: true };
  const time = Date.parse(success);
  if (!Number.isFinite(time)) return { label: 'Collector has not succeeded yet', stale: true };
  return {
    label: 'Collector last success ' + new Date(time).toLocaleString(),
    stale: now - time > 60 * 60 * 1000,
  };
}
