/**
 * A deterministic stand-in for the Context7 endpoints the provider module
 * calls: `GET /api/v2/teamspaces`, `GET /api/v2/usage` and
 * `GET /api/v3/search`.
 *
 * Keys are fake. The scenarios model the interesting upstream answers: two
 * keys in one teamspace, an ambiguous key, a rate limit and an empty search.
 */
export const CONTEXT7_FIXTURE = {
  key: 'ctx7-fixture-key',
  otherKey: 'ctx7-fixture-other-key',
  teamspace: 'team-fixture',
  otherTeamspace: 'team-fixture-work',
  limit: 1_000,
  requests: 412,
  resetsAt: '2027-01-01T00:00:00.000Z',
} as const;

export type Context7UpstreamScenario =
  | 'shared-teamspace'
  | 'separate-teamspaces'
  | 'ambiguous'
  | 'unauthorized'
  | 'rate-limit'
  | 'timeout'
  | 'no-docs'
  | 'upstream';

export function context7Upstream(scenario: Context7UpstreamScenario = 'shared-teamspace') {
  const requests: { url: string; init?: RequestInit }[] = [];
  const teamspaceFor = (key: string) => {
    if (scenario === 'ambiguous')
      return [
        { id: CONTEXT7_FIXTURE.teamspace, isPersonal: true },
        { id: CONTEXT7_FIXTURE.otherTeamspace, isPersonal: false },
      ];
    if (scenario === 'separate-teamspaces')
      return [
        {
          id:
            key === CONTEXT7_FIXTURE.key
              ? CONTEXT7_FIXTURE.teamspace
              : CONTEXT7_FIXTURE.otherTeamspace,
          isPersonal: true,
        },
      ];
    return [{ id: CONTEXT7_FIXTURE.teamspace, isPersonal: true }];
  };
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push({ url, init });
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    const key = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /u, '') ?? '';
    if (scenario === 'unauthorized')
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    if (key !== CONTEXT7_FIXTURE.key && key !== CONTEXT7_FIXTURE.otherKey)
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    if (scenario === 'rate-limit') return Response.json({ error: 'rate_limited' }, { status: 429 });
    if (scenario === 'upstream') return new Response('bad gateway', { status: 502 });
    if (url.endsWith('/v2/teamspaces')) return Response.json({ teamspaces: teamspaceFor(key) });
    if (url.endsWith('/v2/usage'))
      return Response.json({
        plan: 'free',
        usageResetsAt: CONTEXT7_FIXTURE.resetsAt,
        member: { requests: CONTEXT7_FIXTURE.requests, includedInPlan: CONTEXT7_FIXTURE.limit },
      });
    if (scenario === 'no-docs')
      return Response.json({ error: 'no_documentation_found' }, { status: 404 });
    return Response.json({
      infoSnippets: [{ rank: 2, title: 'Info', content: 'second' }],
      codeSnippets: [{ rank: 1, codeTitle: 'Code', codeList: [{ code: 'const a = 1;' }] }],
    });
  };
  return { requests, fetch };
}
