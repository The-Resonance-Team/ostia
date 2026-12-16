import { json } from '../fake-server';

type Stack = { id: number; slug: string; name: string; orgSlug: string; status: string };

/**
 * A stateful stand-in for the Grafana Cloud API endpoints the monitoring
 * adapter calls: `GET /api/orgs/{org}/instances`.
 *
 * It token-checks like the real API (401 on a bad token), scopes stacks by the
 * organization slug in the path, and keeps the real endpoint's quirk: an
 * explicit `pageSize` query parameter is rejected with 409.
 */
export function fakeGrafanaCloud() {
  const tokens: Record<string, string> = {
    'token-default': 'acc-default',
    'token-work': 'acc-work',
  };
  const orgs: Record<string, string> = { 'acc-default': 'xiro', 'acc-work': 'acme' };
  const stacks = new Map<string, Stack[]>();
  stacks.set('xiro', [
    { id: 703303, slug: 'xiro', name: 'xiro.grafana.net', orgSlug: 'xiro', status: 'active' },
    {
      id: 812214,
      slug: 'xiro-metrics',
      name: 'xiro-metrics.grafana.net',
      orgSlug: 'xiro',
      status: 'active',
    },
  ]);
  stacks.set('acme', [
    {
      id: 900001,
      slug: 'acme-prod',
      name: 'acme-prod.grafana.net',
      orgSlug: 'acme',
      status: 'active',
    },
  ]);

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = tokens[token];
    if (!account) return json({ code: 'Unauthorized', message: 'Login Required' }, 401);

    const match = url.pathname.match(/^\/api\/orgs\/([^/]+)\/instances$/u);
    if (!match || request.method !== 'GET') {
      return json({ code: 'NotFound', message: 'Not found' }, 404);
    }
    const org = decodeURIComponent(match[1]!);
    if (org !== orgs[account]) {
      return json(
        { code: 'Forbidden', message: 'You do not have access to this organization' },
        403,
      );
    }
    if (url.searchParams.has('pageSize')) {
      return json(
        { code: 'Conflict', message: 'pageSize is not allowed: the endpoint returns every stack' },
        409,
      );
    }

    const items = stacks.get(org) ?? [];
    return json({
      items,
      orderBy: 'name',
      direction: 'asc',
      total: items.length,
      pages: 1,
      pageSize: 1000000,
      page: 1,
    });
  };
}
