import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareKvCacheAdapter } from './cloudflare-kv.adapter';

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
  cloudflareApiToken: 'fake-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

describe('CloudflareKvCacheAdapter', () => {
  test('lists KV namespaces page by page until the total is reached', async () => {
    const urls: string[] = [];
    const adapter = new CloudflareKvCacheAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const page = Number(new URL(url).searchParams.get('page'));
        return page === 1
          ? json({
              success: true,
              errors: [],
              messages: [],
              result: [
                { id: '0f2ac74b498b48028cb68387c421e279', title: 'sessions', mode: 'instant' },
                { id: '1a3bd85c5a9c59139dc694d5322f380', title: 'rate-limits' },
              ],
              result_info: { page: 1, per_page: 2, count: 2, total_count: 3 },
            })
          : json({
              success: true,
              errors: [],
              messages: [],
              result: [{ id: '2b4ce96d6bad6a240ed7a5e64330491', title: 'feature-flags' }],
              result_info: { page: 2, per_page: 2, count: 1, total_count: 3 },
            });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '0f2ac74b498b48028cb68387c421e279', kind: 'kv-namespace', name: 'sessions' },
        { id: '1a3bd85c5a9c59139dc694d5322f380', kind: 'kv-namespace', name: 'rate-limits' },
        { id: '2b4ce96d6bad6a240ed7a5e64330491', kind: 'kv-namespace', name: 'feature-flags' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toHaveLength(2);
    expect(urls[1]).toEndWith('storage/kv/namespaces?page=2');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareKvCacheAdapter({
      credentials: credentials({ cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "cache": missing cloudflareApiToken/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new CloudflareKvCacheAdapter({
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
      /Cloudflare Workers KV namespace list failed with 403 .*: 10000 Authentication error/,
    );
  });
});

describe('CloudflareKvCacheAdapter.act', () => {
  const VALUE_URL =
    'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/storage/kv/namespaces/0f2ac74b498b48028cb68387c421e279/values/session%3A42';

  function recording(fetch: (request: { url: string; init?: RequestInit }) => Response) {
    const requests: {
      url: string;
      method?: string;
      authorization: string | null;
      body?: string;
    }[] = [];
    const adapter = new CloudflareKvCacheAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          method: init?.method,
          authorization: new Headers(init?.headers).get('authorization'),
          body: init?.body === undefined ? undefined : String(init.body),
        });
        return fetch({ url: String(input), init });
      },
    });
    return { adapter, requests };
  }

  test('a put writes the value to the value endpoint and reports success', async () => {
    const { adapter, requests } = recording(
      () =>
        new Response(JSON.stringify({ success: true, errors: [], messages: [], result: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(
      await adapter.act?.({
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        value: 'cached',
      }),
    ).toEqual({
      delivery: '0f2ac74b498b48028cb68387c421e279/session:42',
      detail: { namespaceId: '0f2ac74b498b48028cb68387c421e279', key: 'session:42', success: true },
    });
    expect(requests).toEqual([
      {
        url: VALUE_URL,
        method: 'PUT',
        authorization: 'Bearer fake-token',
        body: 'cached',
      },
    ]);
  });

  test('a get returns the raw value in the detail', async () => {
    const { adapter, requests } = recording(() => new Response('cached'));

    expect(
      await adapter.act?.({
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        action: 'get',
      }),
    ).toEqual({
      delivery: '0f2ac74b498b48028cb68387c421e279/session:42',
      detail: {
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        value: 'cached',
      },
    });
    expect(requests).toEqual([
      { url: VALUE_URL, method: 'GET', authorization: 'Bearer fake-token', body: undefined },
    ]);
  });

  test('a get returns a stored JSON value as-is, not as an envelope', async () => {
    const stored = JSON.stringify({
      success: false,
      errors: [{ message: 'stored, not an answer' }],
    });
    const { adapter } = recording(() => new Response(stored));

    expect(
      await adapter.act?.({
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        action: 'get',
      }),
    ).toEqual({
      delivery: '0f2ac74b498b48028cb68387c421e279/session:42',
      detail: {
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        value: stored,
      },
    });
  });

  test('a get returns a non-JSON value starting with { as-is instead of throwing', async () => {
    const { adapter } = recording(() => new Response('{not json'));

    expect(
      await adapter.act?.({
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        action: 'get',
      }),
    ).toEqual({
      delivery: '0f2ac74b498b48028cb68387c421e279/session:42',
      detail: {
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        value: '{not json',
      },
    });
  });

  test('a delete removes the key and reports success', async () => {
    const { adapter, requests } = recording(
      () =>
        new Response(JSON.stringify({ success: true, errors: [], messages: [], result: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(
      await adapter.act?.({
        namespaceId: '0f2ac74b498b48028cb68387c421e279',
        key: 'session:42',
        action: 'delete',
      }),
    ).toEqual({
      delivery: '0f2ac74b498b48028cb68387c421e279/session:42',
      detail: { namespaceId: '0f2ac74b498b48028cb68387c421e279', key: 'session:42', success: true },
    });
    expect(requests).toEqual([
      { url: VALUE_URL, method: 'DELETE', authorization: 'Bearer fake-token', body: undefined },
    ]);
  });

  test('act() without a credential is a clear not-configured error', async () => {
    const adapter = new CloudflareKvCacheAdapter({
      credentials: credentials({ cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({ namespaceId: 'ns', key: 'k', value: 'v' })).rejects.toThrow(
      /cloudflare is not configured for "cache": missing cloudflareApiToken/,
    );
  });

  test('act() surfaces a Provider error with its status and message', async () => {
    const { adapter } = recording(
      () =>
        new Response(
          JSON.stringify({
            success: false,
            errors: [{ code: 10000, message: 'Authentication error' }],
            messages: [],
            result: null,
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
    );

    await expect(adapter.act?.({ namespaceId: 'ns', key: 'k', action: 'get' })).rejects.toThrow(
      /Cloudflare Workers KV value get failed with 403 .*: 10000 Authentication error/,
    );
  });

  test('act() rejects a namespaceId or key that tries to escape the path', async () => {
    const { adapter, requests } = recording(() => new Response('unused'));

    await expect(
      adapter.act?.({ namespaceId: '../accounts/other', key: 'k', action: 'get' }),
    ).rejects.toThrow(/the namespace id "\.\.\/accounts\/other" is not a valid path segment/);
    await expect(
      adapter.act?.({ namespaceId: 'ns', key: '../../values/other', action: 'get' }),
    ).rejects.toThrow(/the key "\.\.\/\.\.\/values\/other" is not a valid path segment/);
    expect(requests).toEqual([]);
  });

  test('act() encodes a namespaceId and key with special characters instead of reshaping the path', async () => {
    const { adapter, requests } = recording(() => new Response('cached'));

    await adapter.act?.({ namespaceId: 'ns id', key: 'session:42', action: 'get' });

    expect(requests[0].url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/storage/kv/namespaces/ns%20id/values/session%3A42',
    );
  });

  test('act() needs a namespaceId, a key and, for a put, a value', async () => {
    const { adapter } = recording(() => new Response('unused'));

    await expect(adapter.act?.({ key: 'k', value: 'v' })).rejects.toThrow(
      /cache act\(\) needs a namespaceId and a key/,
    );
    await expect(adapter.act?.({ namespaceId: 'ns', key: 'k' })).rejects.toThrow(
      /cache act\(\) needs a value for a put/,
    );
  });
});
