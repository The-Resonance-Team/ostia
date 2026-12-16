import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareQueuesProvisionAdapter } from './cloudflare-queues.adapter';
import type { FetchLike } from '../http';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type Call = { url: string; method: string; body: string | undefined };

/** A fetch stub that records each call and answers with one fixed response. */
function recording(response: () => Response): { calls: Call[]; fetch: FetchLike } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return response();
    },
  };
}

const CLOUDFLARE_OK = {
  cloudflareApiToken: 'fake-cloudflare-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

const QUEUE_ID = '0e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b';

describe('CloudflareQueuesProvisionAdapter', () => {
  test('creates a queue with the queue_name body', async () => {
    const { calls, fetch } = recording(() =>
      json({
        success: true,
        errors: [],
        messages: [],
        result: { queue_id: QUEUE_ID, queue_name: 'emails' },
      }),
    );
    const adapter = new CloudflareQueuesProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(await adapter.provision({ action: 'create', kind: 'queue', name: 'emails' })).toEqual({
      kind: 'queue',
      name: 'emails',
      resourceId: QUEUE_ID,
      action: 'create',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/queues',
        method: 'POST',
        body: JSON.stringify({ queue_name: 'emails' }),
      },
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('queue');
  });

  test('destroys a queue by id with DELETE', async () => {
    const { calls, fetch } = recording(() => json({ success: true, errors: [], messages: [] }));
    const adapter = new CloudflareQueuesProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(await adapter.provision({ action: 'destroy', kind: 'queue', name: QUEUE_ID })).toEqual({
      kind: 'queue',
      name: QUEUE_ID,
      action: 'destroy',
    });
    expect(calls).toEqual([
      {
        url: `https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/queues/${QUEUE_ID}`,
        method: 'DELETE',
        body: undefined,
      },
    ]);
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const { fetch } = recording(() =>
      json(
        {
          success: false,
          errors: [{ code: 7003, message: 'No route for the URI' }],
          messages: [],
        },
        404,
      ),
    );
    const adapter = new CloudflareQueuesProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    await expect(
      adapter.provision({ action: 'destroy', kind: 'queue', name: QUEUE_ID }),
    ).rejects.toThrow(/Cloudflare Queues delete failed with 404 .*: 7003 No route for the URI/);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareQueuesProvisionAdapter({
      credentials: credentials({ cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'queue', name: 'emails' }),
    ).rejects.toThrow(/cloudflare is not configured for "queue": missing cloudflareApiToken/);
  });
});
