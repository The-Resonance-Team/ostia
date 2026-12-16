import { json } from '../fake-server';

type Teamspace = { id: string; name: string; role: string; ownerPlan: string | null };

/**
 * A stateful stand-in for the Context7 API endpoints the ai adapter calls:
 * `GET /api/v2/teamspaces` and `GET /api/v2/usage`.
 *
 * It token-checks like the real API (401 on a bad key) and scopes teamspaces
 * and usage by the account the key belongs to.
 */
export function fakeContext7() {
  const keys: Record<string, string> = {
    'key-default': 'acc-default',
    'key-work': 'acc-work',
  };
  const teamspaces = new Map<string, Teamspace[]>();
  teamspaces.set('acc-default', [
    { id: '5f0c7a52-1c1a-4b3b-9c2e-0d9f4f6a7b81', name: 'Xiro', role: 'owner', ownerPlan: 'free' },
    {
      id: '9a1d2b43-2d2b-5c4c-0d3f-1e0a5a7b8c92',
      name: 'Personal',
      role: 'owner',
      ownerPlan: 'free',
    },
  ]);
  teamspaces.set('acc-work', [
    {
      id: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
      name: 'Acme Engineering',
      role: 'member',
      ownerPlan: 'team',
    },
  ]);
  const usage = new Map<string, { requests: number; includedInPlan: number }>();
  usage.set('acc-default', { requests: 412, includedInPlan: 1000 });
  usage.set('acc-work', { requests: 900, includedInPlan: 1000 });

  const unauthorized = () =>
    json({ error: 'unauthorized', message: 'Invalid API key. Please check your API key.' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const key = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = keys[key];
    if (!account) return unauthorized();
    if (request.method !== 'GET') return json({ error: 'not_found', message: 'Not Found' }, 404);

    const path = url.pathname.replace(/^\/api/u, '');
    if (path === '/v2/teamspaces') {
      return json({ teamspaces: teamspaces.get(account) ?? [] });
    }
    if (path === '/v2/usage') {
      const used = usage.get(account)!;
      return json({
        plan: 'free',
        usageResetsAt: '2027-01-01T00:00:00.000Z',
        member: used,
        teamspace: { extraRequests: 0, extraCostUsd: 0, spendingLimitUsd: null, daily: [] },
      });
    }
    return json({ error: 'not_found', message: 'Not Found' }, 404);
  };
}
