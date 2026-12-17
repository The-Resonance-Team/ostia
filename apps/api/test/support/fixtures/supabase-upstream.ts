import { SUPABASE_FIXTURE } from '@ostia/contracts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const projects = [
  {
    id: 'deprecated-id-1',
    ref: SUPABASE_FIXTURE.projectRef,
    name: 'app',
    region: 'us-east-1',
    organization_slug: SUPABASE_FIXTURE.organizationSlug,
    status: 'ACTIVE_HEALTHY',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'deprecated-id-2',
    ref: 'zyxwvutsrqponmlkjihg',
    name: 'other',
    region: 'eu-west-1',
    organization_slug: 'other-org',
    status: 'INACTIVE',
    created_at: '2026-01-02T00:00:00Z',
  },
];

/**
 * The Supabase scenarios the integration suite replays: the project with its
 * buckets and functions, a denied function surface, and every failure kind.
 */
export type SupabaseUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed';

export function supabaseUpstream(scenario: SupabaseUpstreamScenario = 'ok') {
  const requests: string[] = [];
  const fetch = async (input: string): Promise<Response> => {
    const url = String(input);
    requests.push(url);
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (scenario === 'unauthorized') return json({ message: 'Unauthorized' }, 401);
    if (scenario === 'forbidden') return json({ message: 'Forbidden' }, 403);
    if (scenario === 'rate-limit') return json({ message: 'slow down' }, 429);
    if (scenario === 'upstream') return json({ message: 'bad gateway' }, 502);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    if (url.endsWith('/v1/projects')) return json(projects);
    if (url.endsWith('/storage/buckets'))
      return json([{ id: 'avatars', name: 'avatars', public: true }]);
    if (url.endsWith('/functions')) {
      if (scenario === 'partial') return json({ message: 'denied' }, 403);
      return json([{ id: 'fn-1', slug: 'hello-world', status: 'ACTIVE', version: 4 }]);
    }
    return json({ message: 'not found' }, 404);
  };
  return { requests, fetch };
}
