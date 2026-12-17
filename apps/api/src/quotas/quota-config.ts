import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';
import type { QuotaUsage, QuotaUsageSource } from './quota';

/**
 * The configured allowances, from `OSTIA_QUOTAS` (the ported
 * `CONTROL_QUOTAS` is still read when the new name is absent).
 *
 * Shape: `{ "<provider>": { "<capability>": { "limit": 100 } } }`, or a bare
 * number for a limit. This is the fallback source when a Provider has no
 * measured usage: the limit comes from configuration, the used count from the
 * local counter.
 */
export type QuotaLimits = Readonly<
  Partial<Record<ProviderName, Readonly<Partial<Record<Capability, number | { limit: number }>>>>>
>;

export function parseQuotaLimits(raw: string | undefined): QuotaLimits {
  if (raw === undefined || raw.trim() === '') return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error('OSTIA_QUOTAS must hold a JSON object');
  return parsed as QuotaLimits;
}

/** The configured limit for one Provider and Capability, or undefined. */
export function quotaLimit(
  limits: QuotaLimits,
  provider: ProviderName,
  capability: Capability,
): number | undefined {
  const entry = limits[provider]?.[capability];
  return typeof entry === 'number' ? entry : entry?.limit;
}

/** The configured limits of this process. */
export function environmentQuotaLimits(
  env: Record<string, string | undefined> = process.env,
): QuotaLimits {
  return parseQuotaLimits(env.OSTIA_QUOTAS ?? env.CONTROL_QUOTAS);
}

/**
 * The configuration usage source: a declared limit with zero used.
 *
 * Used is the local counter's job (see `QuotaCounter`), so this source only
 * answers what the configuration says. No configured limit is unknown quota,
 * never an unlimited one.
 */
export class ConfigQuotaSource implements QuotaUsageSource {
  readonly name = 'config';

  constructor(private readonly limits: QuotaLimits = environmentQuotaLimits()) {}

  async fetchUsage(
    provider: ProviderName,
    capability: Capability,
  ): Promise<QuotaUsage | undefined> {
    const limit = quotaLimit(this.limits, provider, capability);
    if (limit === undefined || limit <= 0) return undefined;
    return { limit, used: 0, remaining: limit };
  }
}
