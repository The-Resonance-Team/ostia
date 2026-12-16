import { context7Allowance, type Context7Usage } from '../../capabilities/ai/context7-usage';
import type { CollectedAllowance, ProviderCollector } from './allowance';
import { ALLOWANCE_STALE_AFTER_MS } from './allowance';
import { providerUsage } from './provider-usage';

const USAGE_URL = 'https://context7.com/api/v2/usage';
const TEAMSPACES_URL = 'https://context7.com/api/v2/teamspaces';

/**
 * Verify Context7's free plan answer: exactly 1,000 included requests in a
 * live monthly window. Any other plan, limit or window is unverified.
 */
export function context7Evidence(payload: unknown, cutoff: number): CollectedAllowance | undefined {
  const usage = context7Allowance(payload as Context7Usage | null);
  if (
    !usage ||
    usage.plan !== 'free' ||
    usage.limit !== 1_000 ||
    usage.windowEnd === undefined ||
    !(usage.windowEnd > cutoff)
  )
    return undefined;
  return {
    source: 'https://context7.com/docs/api-reference/usage/get-api-usage',
    cutoff,
    expiresAt: Math.min(cutoff + ALLOWANCE_STALE_AFTER_MS, usage.windowEnd),
    metrics: [
      {
        metric: 'requests',
        unit: 'requests',
        limit: usage.limit,
        used: usage.used,
        window: { kind: 'month', endsAt: new Date(usage.windowEnd).toISOString() },
      },
    ],
  };
}

/**
 * The one personal teamspace a Context7 key belongs to.
 *
 * A shared allowance is scoped by teamspace, not by token: two Accounts with
 * different keys can spend the same allowance. Anything other than exactly
 * one personal teamspace is unverified, so the caller fails closed.
 */
export async function context7Teamspace(credential: string): Promise<string | undefined> {
  const payload = (await providerUsage(TEAMSPACES_URL, credential)) as {
    teamspaces?: { id?: unknown; isPersonal?: unknown }[];
  } | null;
  const team =
    Array.isArray(payload?.teamspaces) && payload.teamspaces.length === 1
      ? payload.teamspaces[0]
      : undefined;
  return team?.isPersonal === true &&
    typeof team.id === 'string' &&
    /^[A-Za-z0-9_-]{1,128}$/.test(team.id)
    ? team.id
    : undefined;
}

export const context7Collector: ProviderCollector = {
  provider: 'context7',
  capability: 'ai',
  fields: ['context7ApiKey'],
  collect: async (credentials, cutoff) =>
    context7Evidence(await providerUsage(USAGE_URL, credentials.context7ApiKey!), cutoff),
};
