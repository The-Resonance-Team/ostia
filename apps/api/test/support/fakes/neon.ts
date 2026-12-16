import { json } from '../fake-server';

/** One Neon project as the fake stores it. */
type NeonProject = {
  id: string;
  name: string;
  region_id: string;
  platform_id: string;
  pg_version: number;
  org_id: string;
  created_at: string;
};

/**
 * A stateful stand-in for the Neon API endpoints the adapter calls:
 * `GET /api/v2/projects` (cursor-paginated, Bearer API key).
 *
 * The token maps to one organization, and every project is scoped by it, so a
 * second account never sees the first account's projects. The real API
 * returns `{ projects, pagination: { cursor } }`; a page of `pageSize`
 * projects carries the next cursor, the last page carries none.
 */
export function fakeNeon({ pageSize = 2 }: { pageSize?: number } = {}) {
  const tokens: Record<string, { org: string }> = {
    'neon-token-default': { org: 'org-spring-garden-12345' },
    'neon-token-work': { org: 'org-quiet-meadow-67890' },
  };
  const projects = new Map<string, NeonProject>();
  let sequence = 0;

  /** Seeds one project of an account, so inventory has something to list. */
  const seed = (token: string, name: string): NeonProject => {
    const account = tokens[token];
    if (!account) throw new Error(`unknown seed token ${token}`);
    sequence += 1;
    const project: NeonProject = {
      id: `project-${sequence}-${name}`,
      name,
      region_id: 'aws-us-east-2',
      platform_id: 'aws',
      pg_version: 17,
      org_id: account.org,
      created_at: '2026-01-01T00:00:00Z',
    };
    projects.set(project.id, project);
    return project;
  };

  // Every account starts with its own project, under a name only it has.
  seed('neon-token-default', 'app-default');
  seed('neon-token-work', 'app-work');
  seed('neon-token-work', 'staging-work');

  const unauthorized = () => json({ code: 'UNAUTHORIZED', message: 'invalid api key' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = tokens[token];
    if (!account) return unauthorized();

    if (request.method === 'GET' && url.pathname === '/api/v2/projects') {
      const limit = Number(url.searchParams.get('limit') ?? pageSize);
      const own = [...projects.values()].filter((project) => project.org_id === account.org);
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const page = own.slice(offset, offset + limit);
      const next = offset + limit < own.length ? String(offset + limit) : undefined;
      return json({
        projects: page,
        pagination: next === undefined ? {} : { cursor: next },
      });
    }

    return json(
      { code: 'NOT_FOUND', message: `unsupported ${request.method} ${url.pathname}` },
      404,
    );
  };
}
