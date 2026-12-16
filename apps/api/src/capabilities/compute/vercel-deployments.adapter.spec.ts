import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { VercelDeploymentsAdapter } from './vercel-deployments.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const VERCEL_OK = { vercelToken: 'fake-vercel-token' };

/** Deployments as the list endpoint returns them, trimmed to the fields adapters read. */
function deployment(uid: string, name: string) {
  return {
    uid,
    id: uid,
    name,
    url: `${name}-9jaeg38me.vercel.app`,
    readyState: 'READY',
    projectId: `prj_${name}`,
    target: 'production',
  };
}

describe('VercelDeploymentsAdapter', () => {
  test('lists deployments with a Bearer token and follows the pagination cursor', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const adapter = new VercelDeploymentsAdapter({
      credentials: credentials(VERCEL_OK),
      fetch: async (input, init) => {
        const url = String(input);
        calls.push({
          url,
          authorization: new Headers(init?.headers).get('authorization'),
        });
        const until = new URL(url).searchParams.get('until');
        return json(
          until === null
            ? {
                deployments: [deployment('dpl_first', 'docs'), deployment('dpl_second', 'web')],
                pagination: { count: 2, next: 1540095775951, prev: null },
              }
            : {
                deployments: [deployment('dpl_third', 'api')],
                pagination: { count: 1, next: null, prev: 1540095775951 },
              },
        );
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'dpl_first', kind: 'vercel-deployment', name: 'docs' },
        { id: 'dpl_second', kind: 'vercel-deployment', name: 'web' },
        { id: 'dpl_third', kind: 'vercel-deployment', name: 'api' },
      ],
      headroom: 'unknown',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.vercel.com/v7/deployments?limit=100',
        authorization: 'Bearer fake-vercel-token',
      },
      {
        url: 'https://api.vercel.com/v7/deployments?limit=100&until=1540095775951',
        authorization: 'Bearer fake-vercel-token',
      },
    ]);
    expect(adapter.provider).toBe('vercel');
    expect(adapter.capability).toBe('compute');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new VercelDeploymentsAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /vercel is not configured for "compute": missing vercelToken/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new VercelDeploymentsAdapter({
      credentials: credentials(VERCEL_OK),
      fetch: async () =>
        json({ error: { code: 'forbidden', message: 'Not authorized', missingToken: false } }, 403),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Vercel deployment list failed with 403 .*: Not authorized/,
    );
  });
});
