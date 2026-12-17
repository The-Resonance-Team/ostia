/**
 * A deterministic stand-in for the Firecrawl endpoints the provider module
 * calls: `GET /v2/team/credit-usage` and `POST /v2/search`.
 *
 * Every value is a fixture; the key is obviously fake and the scenario names
 * the upstream answer instead of inventing one.
 */
export const FIRECRAWL_FIXTURE = {
  key: 'fc-fixture-key',
  otherKey: 'fc-fixture-other-key',
  planCredits: 1_000,
  remainingCredits: 750,
  billingPeriodStart: '2026-12-01T00:00:00.000Z',
  billingPeriodEnd: '2027-01-01T00:00:00.000Z',
} as const;

export type FirecrawlUpstreamScenario =
  'ok' | 'unauthorized' | 'rate-limit' | 'timeout' | 'upstream' | 'success-false';

export function firecrawlUpstream(scenario: FirecrawlUpstreamScenario = 'ok') {
  const requests: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push({ url, init });
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (scenario === 'unauthorized')
      return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (scenario === 'rate-limit')
      return Response.json({ success: false, error: 'Rate limit exceeded' }, { status: 429 });
    if (scenario === 'upstream') return new Response('bad gateway', { status: 502 });
    if (scenario === 'success-false')
      return Response.json({ success: false, error: 'Query is required' });
    if (url.endsWith('/team/credit-usage'))
      return Response.json({
        success: true,
        data: {
          remainingCredits: FIRECRAWL_FIXTURE.remainingCredits,
          planCredits: FIRECRAWL_FIXTURE.planCredits,
          billingPeriodStart: FIRECRAWL_FIXTURE.billingPeriodStart,
          billingPeriodEnd: FIRECRAWL_FIXTURE.billingPeriodEnd,
        },
      });
    return Response.json({
      success: true,
      id: 'search-fixture-1',
      creditsUsed: 2,
      data: { web: [{ url: 'https://example.test/one', title: 'One' }] },
    });
  };
  return { requests, fetch };
}
