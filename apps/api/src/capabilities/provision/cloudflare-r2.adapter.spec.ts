import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareR2ProvisionAdapter } from './cloudflare-r2.adapter';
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

describe('CloudflareR2ProvisionAdapter', () => {
  test('creates an R2 bucket with the account endpoint and a name body', async () => {
    const { calls, fetch } = recording(() =>
      json({ success: true, errors: [], messages: [], result: { name: 'media' } }),
    );
    const adapter = new CloudflareR2ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(await adapter.provision({ action: 'create', kind: 'r2-bucket', name: 'media' })).toEqual(
      {
        kind: 'r2-bucket',
        name: 'media',
        action: 'create',
      },
    );
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/r2/buckets',
        method: 'POST',
        body: JSON.stringify({ name: 'media' }),
      },
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('storage');
  });

  test('destroys an R2 bucket by name with DELETE', async () => {
    const { calls, fetch } = recording(() =>
      json({ success: true, errors: [], messages: [], result: {} }),
    );
    const adapter = new CloudflareR2ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(
      await adapter.provision({ action: 'destroy', kind: 'r2-bucket', name: 'media' }),
    ).toEqual({
      kind: 'r2-bucket',
      name: 'media',
      action: 'destroy',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/r2/buckets/media',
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
          errors: [{ code: 10006, message: 'Bucket not empty' }],
          messages: [],
          result: null,
        },
        400,
      ),
    );
    const adapter = new CloudflareR2ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    await expect(
      adapter.provision({ action: 'destroy', kind: 'r2-bucket', name: 'media' }),
    ).rejects.toThrow(/Cloudflare R2 bucket delete failed with 400 .*: 10006 Bucket not empty/);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareR2ProvisionAdapter({
      credentials: credentials({ cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'r2-bucket', name: 'media' }),
    ).rejects.toThrow(/cloudflare is not configured for "storage": missing cloudflareApiToken/);
  });
});
