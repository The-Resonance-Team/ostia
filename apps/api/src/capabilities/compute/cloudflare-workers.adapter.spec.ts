import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareWorkersComputeAdapter } from './cloudflare-workers.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const CLOUDFLARE_OK = {
  cloudflareApiToken: 'fake-cloudflare-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

/** Worker scripts as the list endpoint returns them, trimmed to the fields adapters read. */
const SCRIPTS = [
  {
    id: 'control-api',
    etag: '13f6d1e1',
    created_on: '2025-01-10T10:00:00Z',
    modified_on: '2025-06-10T10:00:00Z',
    handlers: ['fetch'],
  },
  {
    id: 'telegram-relay',
    etag: 'a1b2c3d4',
    created_on: '2025-02-10T10:00:00Z',
    modified_on: '2025-07-10T10:00:00Z',
    handlers: ['fetch', 'scheduled'],
  },
];

describe('CloudflareWorkersComputeAdapter', () => {
  test('lists Worker scripts with a Bearer token and the account path', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const adapter = new CloudflareWorkersComputeAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        });
        return json({ success: true, errors: [], messages: [], result: SCRIPTS });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'control-api', kind: 'worker-script', name: 'control-api' },
        { id: 'telegram-relay', kind: 'worker-script', name: 'telegram-relay' },
      ],
      headroom: 'unknown',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/workers/scripts',
        authorization: 'Bearer fake-cloudflare-token',
      },
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('compute');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareWorkersComputeAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-cloudflare-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "compute": missing cloudflareAccountId/,
    );
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const adapter = new CloudflareWorkersComputeAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () =>
        json(
          {
            success: false,
            errors: [{ code: 10000, message: 'Authentication error' }],
            messages: [],
            result: null,
          },
          403,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Cloudflare Workers script list failed with 403 .*: 10000 Authentication error/,
    );
  });
});
