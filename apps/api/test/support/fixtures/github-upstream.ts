import type { GithubFetch } from '../../../src/modules/github/http';

/** The GitHub scenarios the integration suite replays. */
export type GithubUpstreamScenario =
  | 'ok'
  | 'paged'
  | 'repo-failure'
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

type Repository = { full_name: string; permissions?: { admin?: boolean } };

const ADMIN: Repository = { full_name: 'octo-org/control', permissions: { admin: true } };
const READ_ONLY: Repository = { full_name: 'octo-org/docs', permissions: { admin: false } };

function workflows(fullName: string) {
  return {
    total_count: 2,
    workflows: [
      {
        id: 161335,
        name: 'Deploy',
        path: '.github/workflows/deploy.yml',
        state: 'active',
        html_url: `https://github.com/${fullName}/actions/workflows/deploy.yml`,
      },
      {
        id: 269289,
        name: 'Tests',
        path: '.github/workflows/tests.yml',
        state: 'disabled_manually',
      },
    ],
  };
}

/**
 * A stand-in for the GitHub REST endpoints the module reads.
 *
 * `paged` fills the first repository page with 100 entries so the walk must ask
 * for a second; `repo-failure` fails one repository's workflow list after
 * another repository was read.
 */
export function githubUpstream(scenario: GithubUpstreamScenario = 'ok') {
  const calls: string[] = [];
  const fetch: GithubFetch = async (input) => {
    const url = new URL(input);
    calls.push(url.toString());
    if (scenario === 'unauthorized') return json({ message: 'Bad credentials' }, 401);
    if (scenario === 'forbidden') return json({ message: 'Resource not accessible' }, 403);
    if (scenario === 'rate-limit') return json({ message: 'API rate limit exceeded' }, 429);
    if (scenario === 'upstream') return json({ message: 'Server Error' }, 502);
    if (scenario === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    if (url.pathname === '/user/repos') {
      const page = Number(url.searchParams.get('page') ?? '1');
      if (scenario === 'paged' && page === 1)
        return json(
          Array.from({ length: 100 }, (_, index) => ({
            full_name: `octo-org/repo-${index}`,
            permissions: { admin: false },
          })),
        );
      return json(
        scenario === 'repo-failure'
          ? [ADMIN, { full_name: 'octo-org/broken', permissions: { admin: true } }, READ_ONLY]
          : [ADMIN, READ_ONLY],
      );
    }
    const match = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/actions\/workflows$/u);
    if (!match) return json({ message: 'Not Found' }, 404);
    const fullName = match[1]!;
    if (scenario === 'repo-failure' && fullName === 'octo-org/broken')
      return json({ message: 'Workflow read failed' }, 500);
    return json(workflows(fullName));
  };
  return { calls, fetch };
}
