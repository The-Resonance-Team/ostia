import { TURSO_FIXTURE } from '@ostia/contracts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const organizations = [
  { name: 'personal', slug: TURSO_FIXTURE.organizationSlug, type: 'personal' },
  { name: 'team', slug: 'hub', type: 'team' },
];

const database = (name: string, group = 'default') => ({
  Name: name,
  DbId: `db-${name}`,
  Hostname: `${name}-x.turso.io`,
  group,
  primaryRegion: 'aws-us-east-1',
});

/**
 * The Turso scenarios the integration suite replays: both organizations,
 * one denied organization, a forbidden usage read, and every failure kind.
 */
export type TursoUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'usage-forbidden'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed';

export function tursoUpstream(scenario: TursoUpstreamScenario = 'ok') {
  const requests: string[] = [];
  const fetch = async (input: string): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (scenario === 'unauthorized') return json({ error: 'unauthorized' }, 401);
    if (scenario === 'forbidden') return json({ error: 'forbidden' }, 403);
    if (scenario === 'rate-limit') return json({ error: 'slow down' }, 429);
    if (scenario === 'upstream') return json({ error: 'bad gateway' }, 502);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    if (url.endsWith('/v1/organizations')) return json(organizations);
    if (url.endsWith('/hub/databases')) {
      if (scenario === 'partial') return json({ error: 'forbidden' }, 403);
      return json({ databases: [database('control')] });
    }
    if (url.endsWith('/databases')) return json({ databases: [database('app')] });
    if (url.endsWith('/usage')) {
      if (scenario === 'usage-forbidden') return json({ error: 'forbidden' }, 403);
      return json({ organization: { usage: { databases: 500 } } });
    }
    return json({ error: 'not found' }, 404);
  };
  return { requests, fetch };
}
