import { NEON_FIXTURE } from '@ostia/contracts';

/** One Neon project as the fixture stores it. */
type NeonProject = {
  id: string;
  name: string;
  region_id: string;
  platform_id: string;
  pg_version: number;
  org_id: string;
  created_at: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const project = (id: string, org: string): NeonProject => ({
  id,
  name: id,
  region_id: 'aws-us-east-2',
  platform_id: 'aws',
  pg_version: 17,
  org_id: org,
  created_at: '2026-01-01T00:00:00Z',
});

/**
 * The Neon scenarios the integration suite replays: a healthy two-page list,
 * a later page denied, and every failure kind the HTTP layer classifies.
 */
export type NeonUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed';

export function neonUpstream(scenario: NeonUpstreamScenario = 'ok') {
  const requests: string[] = [];
  const fetch = async (input: string): Promise<Response> => {
    requests.push(String(input));
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (scenario === 'unauthorized') return json({ message: 'invalid api key' }, 401);
    if (scenario === 'forbidden') return json({ message: 'forbidden' }, 403);
    if (scenario === 'rate-limit') return json({ message: 'slow down' }, 429);
    if (scenario === 'upstream') return json({ message: 'bad gateway' }, 502);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    const cursor = new URL(String(input)).searchParams.get('cursor');
    if (cursor === 'page-2' && scenario === 'partial') return json({ message: 'denied' }, 403);
    if (cursor === null)
      return json({
        projects: [project(NEON_FIXTURE.projectId, NEON_FIXTURE.organizationId)],
        pagination: { cursor: 'page-2' },
      });
    return json({
      projects: [project('winter-boat-259881', 'org-quiet-meadow-67890')],
      pagination: {},
    });
  };
  return { requests, fetch };
}
