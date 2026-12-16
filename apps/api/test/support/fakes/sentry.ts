import { json } from '../fake-server';

type Organization = { id: string; slug: string };
type Project = { id: string; slug: string; platform?: string; status?: string };

/** The real API's page-size rules: per_page defaults to 25 and maxes out at 100. */
const DEFAULT_PER_PAGE = 25;
const MAX_PER_PAGE = 100;

/**
 * A stateful stand-in for the Sentry API endpoints the monitoring adapter
 * calls: `GET /api/0/organizations/` and
 * `GET /api/0/organizations/{org}/projects/`.
 *
 * It token-checks like the real API (401 on a bad token), scopes projects by
 * the organizations the token can see, honors `per_page`, and paginates with
 * the `Link` header exactly the way Sentry does: `<url>; rel="next";
 * results="true"; cursor="offset:count:direction"`, with `results="false"` on
 * the last page even though the relation is still present.
 */
export function fakeSentry() {
  const tokens: Record<string, string> = {
    'token-default': 'acc-default',
    'token-work': 'acc-work',
  };
  const organizations = new Map<string, Organization[]>();
  const projects = new Map<string, Map<string, Project[]>>();

  const many: Project[] = Array.from({ length: 105 }, (_, index) => ({
    id: String(1000 + index),
    slug: `project-${String(index + 1).padStart(3, '0')}`,
    platform: 'javascript',
    status: 'active',
  }));
  organizations.set('acc-default', [
    { id: '2', slug: 'the-interstellar-jurisdiction' },
    { id: '6', slug: 'side-jurisdiction' },
  ]);
  projects.set(
    'acc-default',
    new Map([
      ['the-interstellar-jurisdiction', many],
      ['side-jurisdiction', [{ id: '4', slug: 'dark-matter', platform: 'python' }]],
    ]),
  );
  organizations.set('acc-work', [{ id: '7', slug: 'work-jurisdiction' }]);
  projects.set('acc-work', new Map([['work-jurisdiction', [{ id: '8', slug: 'payroll' }]]]));

  const unauthorized = () => json({ detail: 'Invalid token' }, 401);

  /** One Sentry list page with its Link header. */
  const page = <T>(url: URL, items: T[], perPage: number): Response => {
    const cursor = url.searchParams.get('cursor');
    const offset = cursor === null ? 0 : Number(cursor.split(':')[0]) || 0;
    const slice = items.slice(offset, offset + perPage);
    const nextOffset = offset + slice.length;
    const last = nextOffset >= items.length;
    // The real API's Link header points at the public host, not the local fake.
    const nextUrl = `https://sentry.io${url.pathname}?per_page=${perPage}&cursor=${nextOffset}:0:0`;
    const link = `<${nextUrl}>; rel="next"; results="${last ? 'false' : 'true'}"; cursor="${nextOffset}:0:0"`;
    return new Response(JSON.stringify(slice), {
      status: 200,
      headers: { 'content-type': 'application/json', link },
    });
  };

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = tokens[token];
    if (!account) return unauthorized();
    if (request.method !== 'GET') return json({ detail: 'Method not allowed' }, 405);

    const path = url.pathname.replace(/^\/api\/0/u, '');
    const perPage = Math.min(
      MAX_PER_PAGE,
      Math.max(1, Number(url.searchParams.get('per_page') ?? DEFAULT_PER_PAGE) || DEFAULT_PER_PAGE),
    );

    if (path === '/organizations/') {
      const orgs = (organizations.get(account) ?? []).map((org) => ({
        ...org,
        name: org.slug,
        status: { id: 'active', name: 'active' },
      }));
      return page(url, orgs, perPage);
    }

    const match = path.match(/^\/organizations\/([^/]+)\/projects\/$/u);
    if (!match) return json({ detail: 'The requested resource does not exist' }, 404);
    const orgSlug = decodeURIComponent(match[1]!);
    const visible = organizations.get(account)?.some((org) => org.slug === orgSlug) ?? false;
    if (!visible) return json({ detail: 'You do not have the required scope.' }, 403);
    return page(url, projects.get(account)?.get(orgSlug) ?? [], perPage);
  };
}
