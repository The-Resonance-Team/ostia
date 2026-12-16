import { Firecrawl, type CreditUsage } from 'firecrawl';
import { firecrawlAllowance } from '../../capabilities/search/firecrawl-usage';
import type { CollectedAllowance, ProviderCollector } from './allowance';
import { ALLOWANCE_STALE_AFTER_MS } from './allowance';

const SOURCE = 'https://docs.firecrawl.dev/api-reference/endpoint/credit-usage';
const PLAN_CREDITS = 1_000;
const TIMEOUT_MS = 8_000;

/**
 * Verify Firecrawl's free credit allowance inside a live billing period.
 *
 * The JS SDK's `getCreditUsage()` reads `GET /v2/team/credit-usage`; it is the
 * one client this measurement uses, so the endpoint and its response shape
 * live here and not in the allowance code.
 */
export function firecrawlEvidence(
  usage: CreditUsage,
  cutoff: number,
): CollectedAllowance | undefined {
  const { limit, used, start, end } = firecrawlAllowance(usage) ?? {};
  if (
    limit !== PLAN_CREDITS ||
    used === undefined ||
    start === undefined ||
    end === undefined ||
    !(start <= cutoff && cutoff < end) ||
    end - start > 32 * 86_400_000
  )
    return undefined;
  return {
    source: SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + ALLOWANCE_STALE_AFTER_MS, end),
    metrics: [
      {
        metric: 'credits',
        unit: 'credits',
        limit,
        used,
        window: {
          kind: 'month',
          startsAt: new Date(start).toISOString(),
          endsAt: new Date(end).toISOString(),
        },
      },
    ],
  };
}

export const firecrawlCollector: ProviderCollector = {
  provider: 'firecrawl',
  capability: 'search',
  fields: ['firecrawlApiKey'],
  collect: async (credentials, cutoff) => {
    const client = new Firecrawl({
      apiKey: credentials.firecrawlApiKey!,
      maxRetries: 0,
      timeoutMs: TIMEOUT_MS,
    });
    return firecrawlEvidence(await client.getCreditUsage(), cutoff);
  },
};
