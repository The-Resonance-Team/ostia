import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { GithubActionsComputeAdapter, GITHUB_API_BASE } from './github-actions.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const GITHUB_OK = { githubToken: 'fake-github-token' };

describe('GithubActionsComputeAdapter', () => {
  test('lists the workflows of the repositories the token can administer', async () => {
    const requests: { url: string; authorization: string | null; accept: string | null }[] = [];
    const adapter = new GithubActionsComputeAdapter({
      credentials: credentials(GITHUB_OK),
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          authorization: headers.get('authorization'),
          accept: headers.get('accept'),
        });
        const url = String(input);
        if (url.startsWith(`${GITHUB_API_BASE}/user/repos`)) {
          return json([
            { full_name: 'octo-org/control', permissions: { admin: true } },
            { full_name: 'octo-org/docs', permissions: { admin: false, push: true } },
            { full_name: 'someone/elsewhere' },
          ]);
        }
        if (url.startsWith(`${GITHUB_API_BASE}/repos/octo-org/control/actions/workflows`)) {
          return json({
            total_count: 2,
            workflows: [
              {
                id: 161335,
                name: 'Deploy',
                path: '.github/workflows/deploy.yml',
                state: 'active',
              },
              {
                id: 269289,
                name: 'Tests',
                path: '.github/workflows/tests.yml',
                state: 'disabled_manually',
              },
            ],
          });
        }
        return json({ message: 'Not Found' }, 404);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'octo-org/control:161335', kind: 'github-workflow', name: 'Deploy' },
        { id: 'octo-org/control:269289', kind: 'github-workflow', name: 'Tests' },
      ],
      headroom: 'unknown',
    });
    expect(requests).toEqual([
      {
        url: `${GITHUB_API_BASE}/user/repos?per_page=100&page=1`,
        authorization: 'Bearer fake-github-token',
        accept: 'application/vnd.github+json',
      },
      {
        url: `${GITHUB_API_BASE}/repos/octo-org/control/actions/workflows?per_page=100&page=1`,
        authorization: 'Bearer fake-github-token',
        accept: 'application/vnd.github+json',
      },
    ]);
    expect(adapter.provider).toBe('github');
    expect(adapter.capability).toBe('compute');
  });

  test('pages the repository list until a short page', async () => {
    const urls: string[] = [];
    const adapter = new GithubActionsComputeAdapter({
      credentials: credentials(GITHUB_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.startsWith(`${GITHUB_API_BASE}/user/repos`)) {
          const page = Number(new URL(url).searchParams.get('page'));
          // Exactly 100 repositories on page 1 keeps the walk going.
          return json(
            page === 1
              ? Array.from({ length: 100 }, (_, i) => ({
                  full_name: `octo-org/repo-${i}`,
                  permissions: { admin: false },
                }))
              : [{ full_name: 'octo-org/control', permissions: { admin: true } }],
          );
        }
        return json({ total_count: 0, workflows: [] });
      },
    });

    expect(await adapter.inventory()).toEqual({ resources: [], headroom: 'unknown' });
    expect(urls).toEqual([
      `${GITHUB_API_BASE}/user/repos?per_page=100&page=1`,
      `${GITHUB_API_BASE}/user/repos?per_page=100&page=2`,
      `${GITHUB_API_BASE}/repos/octo-org/control/actions/workflows?per_page=100&page=1`,
    ]);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new GithubActionsComputeAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /github is not configured for "compute": missing githubToken/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new GithubActionsComputeAdapter({
      credentials: credentials(GITHUB_OK),
      fetch: async () => json({ message: 'Bad credentials' }, 401),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /GitHub repository list failed with 401 .*: Bad credentials/,
    );
  });
});
