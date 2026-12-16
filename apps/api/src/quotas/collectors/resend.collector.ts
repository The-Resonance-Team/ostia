import type { AllowanceMetric, CollectedAllowance, ProviderCollector } from './allowance';
import { ALLOWANCE_STALE_AFTER_MS } from './allowance';
import { providerUsage } from './provider-usage';

const USAGE_URL = 'https://api.resend.com/usage';
const SOURCE = 'https://resend.com/docs/api-reference/usage/retrieve-usage';
const LIMITS = { daily: 100, monthly: 3_000 } as const;

/** Verify Resend's free email allowance for the daily and monthly windows. */
export function resendEvidence(payload: unknown, cutoff: number): CollectedAllowance | undefined {
  const response = payload as {
    emails?: Record<string, { limit?: number; used?: number; resets_at?: string }>;
  } | null;
  const metrics: AllowanceMetric[] = [];
  for (const [window, limit] of Object.entries(LIMITS)) {
    const usage = response?.emails?.[window];
    const windowEnd = Date.parse(usage?.resets_at ?? '');
    if (
      usage?.limit !== limit ||
      typeof usage.used !== 'number' ||
      !Number.isSafeInteger(usage.used) ||
      usage.used < 0 ||
      !(windowEnd > cutoff)
    )
      return undefined;
    metrics.push({
      metric: `email-${window}`,
      unit: 'emails',
      limit,
      used: usage.used,
      window: {
        kind: window === 'daily' ? 'day' : 'month',
        endsAt: new Date(windowEnd).toISOString(),
      },
    });
  }
  const windowEnd = Math.min(...metrics.map((metric) => Date.parse(metric.window.endsAt ?? '')));
  return {
    source: SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + ALLOWANCE_STALE_AFTER_MS, windowEnd),
    metrics,
  };
}

export const resendCollector: ProviderCollector = {
  provider: 'resend',
  capability: 'notifications',
  fields: ['resendApiKey'],
  collect: async (credentials, cutoff) =>
    resendEvidence(await providerUsage(USAGE_URL, credentials.resendApiKey!), cutoff),
};
