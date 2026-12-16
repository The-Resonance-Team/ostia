import { json } from '../fake-server';

type TeamState = {
  remainingCredits: number;
  planCredits: number;
  searches: { id: string; query: string; limit?: number; urls: string[] }[];
};

/**
 * A stateful stand-in for the Firecrawl API endpoints the search adapter
 * calls: `GET /v2/team/credit-usage` and `POST /v2/search`.
 *
 * It token-checks like the real API (401 on a bad key), scopes credits by the
 * team the key belongs to, and charges one credit per search result so the
 * credit-usage figure moves after an act.
 */
export function fakeFirecrawl() {
  const keys: Record<string, string> = {
    'key-default': 'acc-default',
    'key-work': 'acc-work',
  };
  const teams = new Map<string, TeamState>();
  teams.set('acc-default', { remainingCredits: 125000, planCredits: 500000, searches: [] });
  // A small plan so one search's credit cost visibly moves the headroom.
  teams.set('acc-work', { remainingCredits: 40, planCredits: 100, searches: [] });

  const unauthorized = () => json({ success: false, error: 'Unauthorized' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const key = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = keys[key];
    if (!account) return unauthorized();
    const team = teams.get(account)!;
    const path = url.pathname.replace(/^\/v2/u, '');

    if (request.method === 'GET' && path === '/team/credit-usage') {
      return json({
        success: true,
        data: {
          remainingCredits: team.remainingCredits,
          planCredits: team.planCredits,
          billingPeriodStart: '2026-12-01T00:00:00Z',
          billingPeriodEnd: '2026-12-31T23:59:59Z',
        },
      });
    }

    if (request.method === 'POST' && path === '/search') {
      const body = (await request.json().catch(() => ({}))) as { query?: string; limit?: number };
      if (!body.query) return json({ success: false, error: 'Query is required' }, 400);
      const limit = body.limit ?? 2;
      const urls = Array.from(
        { length: limit },
        (_, index) => `https://example.dev/${encodeURIComponent(body.query!)}/${index + 1}`,
      );
      const id = crypto.randomUUID();
      team.searches.push({ id, query: body.query, limit: body.limit, urls });
      team.remainingCredits = Math.max(0, team.remainingCredits - urls.length);
      return json({
        success: true,
        id,
        creditsUsed: urls.length,
        data: { web: urls.map((url, index) => ({ url, title: `Result ${index + 1}` })) },
      });
    }

    return json({ success: false, error: 'Not Found' }, 404);
  };
}
