import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { SentryMonitoringAdapter } from './sentry.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const SENTRY_OK = { sentryAuthToken: 'fake-sentry-auth-token' };

const ORGANIZATIONS = [
  {
    id: '2',
    slug: 'the-interstellar-jurisdiction',
    name: 'The Interstellar Jurisdiction',
    dateCreated: '2018-11-06T21:19:55.101Z',
    status: { id: 'active', name: 'active' },
    links: { organizationUrl: 'https://the-interstellar-jurisdiction.sentry.io' },
  },
];

const PROJECTS = [
  {
    id: '3',
    slug: 'prime-mover',
    name: 'Prime Mover',
    platform: 'javascript',
    dateCreated: '2018-11-06T21:19:58.536Z',
    hasAccess: true,
    status: 'active',
  },
  {
    id: '4',
    slug: 'dark-matter',
    name: 'Dark Matter',
    platform: 'python',
    dateCreated: '2019-02-11T09:03:12.112Z',
    hasAccess: true,
    status: 'active',
  },
];

describe('SentryMonitoringAdapter', () => {
  test('lists the projects of every organization with a bearer auth token', async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const adapter = new SentryMonitoringAdapter({
      credentials: credentials(SENTRY_OK),
      fetch: async (input, init) => {
        const url = String(input);
        requests.push({
          url,
          authorization: new Headers(init?.headers).get('authorization'),
        });
        if (url.includes('/organizations/the-interstellar-jurisdiction/projects/')) {
          return json(PROJECTS);
        }
        if (url.endsWith('/organizations/?per_page=100')) return json(ORGANIZATIONS);
        return json({ detail: 'not found' }, 404);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '3', kind: 'sentry-project', name: 'prime-mover' },
        { id: '4', kind: 'sentry-project', name: 'dark-matter' },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url)).toEqual([
      'https://sentry.io/api/0/organizations/?per_page=100',
      'https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?per_page=100',
    ]);
    expect(
      requests.every(({ authorization }) => authorization === 'Bearer fake-sentry-auth-token'),
    ).toBe(true);
    expect(adapter.provider).toBe('sentry');
    expect(adapter.capability).toBe('monitoring');
  });

  test('follows the Link header to the next project page', async () => {
    const nextPage =
      '<https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?cursor=0:100:0>; rel="next"; results="true"; cursor="0:100:0"';
    const lastPage =
      '<https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?cursor=0:0:1>; rel="previous"; results="true"; cursor="0:0:1", <https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?cursor=0:200:0>; rel="next"; results="false"; cursor="0:200:0"';
    const urls: string[] = [];
    const adapter = new SentryMonitoringAdapter({
      credentials: credentials(SENTRY_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.endsWith('/organizations/?per_page=100')) return json(ORGANIZATIONS);
        if (url.includes('cursor=0:100:0')) return json([PROJECTS[1]], 200, { link: lastPage });
        return json([PROJECTS[0]], 200, { link: nextPage });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '3', kind: 'sentry-project', name: 'prime-mover' },
        { id: '4', kind: 'sentry-project', name: 'dark-matter' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toEqual([
      'https://sentry.io/api/0/organizations/?per_page=100',
      'https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?per_page=100',
      'https://sentry.io/api/0/organizations/the-interstellar-jurisdiction/projects/?cursor=0:100:0',
    ]);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new SentryMonitoringAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /sentry is not configured for "monitoring": missing sentryAuthToken/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new SentryMonitoringAdapter({
      credentials: credentials(SENTRY_OK),
      fetch: async () => json({ detail: 'You do not have the required scope.' }, 403),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Sentry organization list failed with 403 .*: You do not have the required scope\./,
    );
  });
});
