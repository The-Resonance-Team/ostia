import type { SentryFetch } from '../../../src/modules/sentry/http';

/** The Sentry scenarios the integration suite replays. */
export type SentryUpstreamScenario =
  | 'ok'
  | 'org-failure'
  | 'repeated'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const ORGANIZATIONS = [
  { id: '2', slug: 'fixture-org', name: 'Fixture Org' },
  { id: '7', slug: 'other-org', name: 'Other Org' },
];

const MANY = Array.from({ length: 105 }, (_, index) => ({
  id: String(1000 + index),
  slug: `project-${String(index + 1).padStart(3, '0')}`,
  name: `Project ${index + 1}`,
  platform: 'javascript',
  status: 'active',
}));

const PROJECTS: Record<string, unknown[]> = {
  'fixture-org': MANY,
  'other-org': [
    { id: '8', slug: 'payroll', name: 'Payroll', platform: 'python', status: 'active' },
  ],
};

/**
 * A stand-in for the Sentry list endpoints.
 *
 * `org-failure` denies one organization's projects after another was read;
 * `repeated` keeps pointing at the same next cursor, which the adapter's
 * repeat guard must stop. Pages follow the real API's Link header shape,
 * including results="false" on the last page.
 */
export function sentryUpstream(scenario: SentryUpstreamScenario = 'ok') {
  const calls: string[] = [];
  const page = <T>(url: URL, items: T[], forceRepeat = false): Response => {
    const perPage = Number(url.searchParams.get('per_page') ?? '100');
    const cursor = url.searchParams.get('cursor');
    const offset = cursor === null ? 0 : Number(cursor.split(':')[0]) || 0;
    const slice = items.slice(offset, offset + perPage);
    const nextOffset = forceRepeat ? 100 : offset + slice.length;
    const last = !forceRepeat && nextOffset >= items.length;
    const nextUrl = `https://sentry.io${url.pathname}?per_page=${perPage}&cursor=${nextOffset}:0:0`;
    const link = `<${nextUrl}>; rel="next"; results="${last ? 'false' : 'true'}"; cursor="${nextOffset}:0:0"`;
    return new Response(JSON.stringify(slice), {
      status: 200,
      headers: { 'content-type': 'application/json', link },
    });
  };
  const fetch: SentryFetch = async (input) => {
    const url = new URL(input);
    calls.push(url.toString());
    if (scenario === 'unauthorized') return json({ detail: 'Invalid token' }, 401);
    if (scenario === 'forbidden')
      return json({ detail: 'You do not have the required scope.' }, 403);
    if (scenario === 'rate-limit') return json({ detail: 'Rate limited' }, 429);
    if (scenario === 'upstream') return json({ detail: 'Server Error' }, 502);
    if (scenario === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    const path = url.pathname;
    if (path === '/api/0/organizations/') return page(url, ORGANIZATIONS);
    const match = path.match(/^\/api\/0\/organizations\/([^/]+)\/projects\/$/u);
    if (!match) return json({ detail: 'The requested resource does not exist' }, 404);
    const slug = decodeURIComponent(match[1]!);
    if (scenario === 'org-failure' && slug === 'other-org')
      return json({ detail: 'Project read failed' }, 500);
    return page(
      url,
      PROJECTS[slug] ?? [],
      scenario === 'repeated' && url.searchParams.has('cursor'),
    );
  };
  return { calls, fetch };
}
