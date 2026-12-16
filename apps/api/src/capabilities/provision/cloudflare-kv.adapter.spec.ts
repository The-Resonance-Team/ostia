import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareKvProvisionAdapter } from './cloudflare-kv.adapter';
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

const NAMESPACE_ID = '0f2ac74b498b48028cb68387c421e279';

describe('CloudflareKvProvisionAdapter', () => {
  test('creates a KV namespace with the title body', async () => {
    const { calls, fetch } = recording(() =>
      json({
        success: true,
        errors: [],
        messages: [],
        result: { id: NAMESPACE_ID, title: 'sessions' },
      }),
    );
    const adapter = new CloudflareKvProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(
      await adapter.provision({ action: 'create', kind: 'kv-namespace', name: 'sessions' }),
    ).toEqual({
      kind: 'kv-namespace',
      name: 'sessions',
      resourceId: NAMESPACE_ID,
      action: 'create',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/storage/kv/namespaces',
        method: 'POST',
        body: JSON.stringify({ title: 'sessions' }),
      },
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('cache');
  });

  test('destroys a KV namespace by id with DELETE', async () => {
    const { calls, fetch } = recording(() =>
      json({ success: true, errors: [], messages: [], result: null }),
    );
    const adapter = new CloudflareKvProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(
      await adapter.provision({ action: 'destroy', kind: 'kv-namespace', name: NAMESPACE_ID }),
    ).toEqual({ kind: 'kv-namespace', name: NAMESPACE_ID, action: 'destroy' });
    expect(calls).toEqual([
      {
        url: `https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/storage/kv/namespaces/${NAMESPACE_ID}`,
        method: 'DELETE',
        body: undefined,
      },
    ]);
  });

  test('a destroy rejects a name that tries to escape the path', async () => {
    const { calls, fetch } = recording(() =>
      json({ success: true, errors: [], messages: [], result: null }),
    );
    const adapter = new CloudflareKvProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    await expect(
      adapter.provision({ action: 'destroy', kind: 'kv-namespace', name: '../../accounts/other' }),
    ).rejects.toThrow(
      /the resource name "\.\.\/\.\.\/accounts\/other" is not a valid path segment/,
    );
    expect(calls).toEqual([]);
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const { fetch } = recording(() =>
      json(
        {
          success: false,
          errors: [{ code: 10014, message: 'namespace already exists' }],
          messages: [],
          result: null,
        },
        400,
      ),
    );
    const adapter = new CloudflareKvProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'kv-namespace', name: 'sessions' }),
    ).rejects.toThrow(
      /Cloudflare Workers KV namespace create failed with 400 .*: 10014 namespace already exists/,
    );
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareKvProvisionAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'kv-namespace', name: 'sessions' }),
    ).rejects.toThrow(
      /cloudflare is not configured for "cache": missing cloudflareApiToken, cloudflareAccountId/,
    );
  });
});
