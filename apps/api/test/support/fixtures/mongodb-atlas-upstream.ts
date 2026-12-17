import { ATLAS_FIXTURE } from '@ostia/contracts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const groups = [
  { id: ATLAS_FIXTURE.projectId, name: 'app' },
  { id: '5e2211c17a3e5a48f5497de4', name: 'team' },
];

/**
 * The Atlas scenarios the integration suite replays: the two projects paged
 * with their clusters, one denied project, and every failure kind. The fake
 * answers the Digest challenge before any scenario runs.
 */
export type AtlasUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed';

export function atlasUpstream(scenario: AtlasUpstreamScenario = 'ok') {
  const requests: { url: string; authorization: string | null }[] = [];
  let challenged = 0;
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    const authorization = new Headers(init?.headers).get('authorization');
    requests.push({ url: String(input), authorization });
    if (authorization === null) {
      challenged += 1;
      return new Response(JSON.stringify({ error: 401, detail: 'You are not authorized.' }), {
        status: 401,
        headers: {
          'www-authenticate':
            'Digest realm="MMS Public API", nonce="dcdd0fdcfb0d4a2b", qop="auth", algorithm=MD5',
        },
      });
    }
    if (scenario === 'unauthorized') return json({ error: 401, detail: 'invalid digest' }, 401);
    if (scenario === 'forbidden') return json({ error: 403, detail: 'forbidden' }, 403);
    if (scenario === 'rate-limit') return json({ error: 429, detail: 'slow down' }, 429);
    if (scenario === 'upstream') return json({ error: 500, detail: 'bad gateway' }, 500);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    const url = new URL(String(input));
    if (url.pathname.endsWith('/groups')) {
      const pageNum = Number(url.searchParams.get('pageNum'));
      return json({ results: [groups[pageNum - 1]], totalCount: groups.length });
    }
    const match = /\/groups\/([^/]+)\/clusters/u.exec(url.pathname);
    if (match) {
      if (scenario === 'partial' && match[1] === groups[1].id)
        return json({ error: 403, detail: 'denied' }, 403);
      return json({
        results: [
          {
            id: `cluster-${match[1]}`,
            name: `Cluster-${match[1]}`,
            clusterType: 'REPLICASET',
            stateName: 'IDLE',
          },
        ],
        totalCount: 1,
      });
    }
    return json({ error: 404, detail: 'not found' }, 404);
  };
  return { requests, fetch, challenged: () => challenged };
}
