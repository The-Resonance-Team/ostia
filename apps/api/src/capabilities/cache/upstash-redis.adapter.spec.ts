import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { UpstashRedisCacheAdapter } from './upstash-redis.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

const UPSTASH_OK = { upstashEmail: 'dev@example.com', upstashApiKey: 'fake-key' };

describe('UpstashRedisCacheAdapter', () => {
  test('lists Redis databases with Basic auth from the email and API key', async () => {
    let requested: { url: string; authorization: string | null } | undefined;
    const adapter = new UpstashRedisCacheAdapter({
      credentials: credentials(UPSTASH_OK),
      fetch: async (input, init) => {
        requested = {
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        };
        return new Response(
          JSON.stringify([
            {
              database_id: '96ad0856-03b1-4ee7-9666-e81abd0349e1',
              database_name: 'sessions',
              database_type: 'free',
              region: 'global',
              port: 6379,
              state: 'active',
              endpoint: 'beloved-stallion-58500',
              type: 'free',
            },
            {
              database_id: 'a7be1967-14c2-4ff8-a777-f92bce1450f2',
              database_name: 'rate-limits',
              database_type: 'Pay as You Go',
              region: 'global',
              state: 'active',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        {
          id: '96ad0856-03b1-4ee7-9666-e81abd0349e1',
          kind: 'redis-database',
          name: 'sessions',
        },
        {
          id: 'a7be1967-14c2-4ff8-a777-f92bce1450f2',
          kind: 'redis-database',
          name: 'rate-limits',
        },
      ],
      headroom: 'unknown',
    });
    expect(requested?.url).toBe('https://api.upstash.com/v2/redis/databases');
    expect(requested?.authorization).toBe(
      `Basic ${Buffer.from('dev@example.com:fake-key').toString('base64')}`,
    );
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new UpstashRedisCacheAdapter({
      credentials: credentials({ upstashEmail: 'dev@example.com' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /upstash is not configured for "cache": missing upstashApiKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new UpstashRedisCacheAdapter({
      credentials: credentials(UPSTASH_OK),
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Invalid credentials' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Upstash Redis database list failed with 401 .*: Invalid credentials/,
    );
  });
});

describe('UpstashRedisCacheAdapter.act', () => {
  const ENDPOINT = 'us1-merry-cat-32748.upstash.io';

  function recording(fetch: (request: { url: string; init?: RequestInit }) => Response) {
    const requests: {
      url: string;
      method?: string;
      authorization: string | null;
      contentType: string | null;
      body?: string;
    }[] = [];
    const adapter = new UpstashRedisCacheAdapter({
      credentials: credentials(UPSTASH_OK),
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          method: init?.method,
          authorization: headers.get('authorization'),
          contentType: headers.get('content-type'),
          body: init?.body === undefined ? undefined : String(init.body),
        });
        return fetch({ url: String(input), init });
      },
    });
    return { adapter, requests };
  }

  test('a set sends the value as the POST body with a Bearer token', async () => {
    const { adapter, requests } = recording(
      () =>
        new Response(JSON.stringify({ result: 'OK' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(
      await adapter.act?.({
        endpoint: ENDPOINT,
        action: 'set',
        key: 'session:42',
        value: 'cached',
      }),
    ).toEqual({
      delivery: `${ENDPOINT}/session:42`,
      detail: { endpoint: ENDPOINT, key: 'session:42', action: 'set', result: 'OK' },
    });
    expect(requests).toEqual([
      {
        url: `https://${ENDPOINT}/set/session%3A42`,
        method: 'POST',
        authorization: 'Bearer fake-key',
        contentType: 'application/octet-stream',
        body: 'cached',
      },
    ]);
  });

  test('a get returns the value, accepting a full https URL as the endpoint', async () => {
    const { adapter, requests } = recording(
      () =>
        new Response(JSON.stringify({ result: 'cached' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(
      await adapter.act?.({ endpoint: `https://${ENDPOINT}/`, action: 'get', key: 'session:42' }),
    ).toEqual({
      delivery: `${ENDPOINT}/session:42`,
      detail: { endpoint: ENDPOINT, key: 'session:42', action: 'get', result: 'cached' },
    });
    expect(requests[0]).toEqual({
      url: `https://${ENDPOINT}/get/session%3A42`,
      method: 'GET',
      authorization: 'Bearer fake-key',
      contentType: null,
      body: undefined,
    });
  });

  test('a delete runs DEL and reports the deleted count', async () => {
    const { adapter, requests } = recording(
      () =>
        new Response(JSON.stringify({ result: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    expect(
      await adapter.act?.({ endpoint: ENDPOINT, action: 'delete', key: 'session:42' }),
    ).toEqual({
      delivery: `${ENDPOINT}/session:42`,
      detail: { endpoint: ENDPOINT, key: 'session:42', action: 'delete', result: 1 },
    });
    expect(requests[0].url).toBe(`https://${ENDPOINT}/del/session%3A42`);
    expect(requests[0].method).toBe('POST');
  });

  test('act() without a credential is a clear not-configured error', async () => {
    const adapter = new UpstashRedisCacheAdapter({
      credentials: credentials({ upstashEmail: 'dev@example.com' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({ endpoint: ENDPOINT, action: 'get', key: 'k' })).rejects.toThrow(
      /upstash is not configured for "cache": missing upstashApiKey/,
    );
  });

  test('act() surfaces an HTTP Provider error with its status and message', async () => {
    const { adapter } = recording(
      () =>
        new Response(JSON.stringify({ error: 'WRONGPASS invalid password' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await expect(adapter.act?.({ endpoint: ENDPOINT, action: 'get', key: 'k' })).rejects.toThrow(
      /Upstash Redis GET failed with 401 .*: WRONGPASS invalid password/,
    );
  });

  test('act() treats a 200 with an error field as an error, not an empty success', async () => {
    const { adapter } = recording(
      () =>
        new Response(JSON.stringify({ error: 'ERR wrong number of arguments' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await expect(adapter.act?.({ endpoint: ENDPOINT, action: 'get', key: 'k' })).rejects.toThrow(
      /Upstash Redis GET failed: ERR wrong number of arguments/,
    );
  });

  test('act() never sends the token to a host that is not an Upstash endpoint', async () => {
    const { adapter, requests } = recording(() => new Response('unused'));

    await expect(
      adapter.act?.({ endpoint: 'evil.example.com', action: 'get', key: 'k' }),
    ).rejects.toThrow(
      /Upstash Redis GET needs an Upstash endpoint like "us1-merry-cat-32748\.upstash\.io", not "evil\.example\.com"/,
    );
    await expect(
      adapter.act?.({ endpoint: 'https://upstash.io.evil.example.com', action: 'get', key: 'k' }),
    ).rejects.toThrow(/needs an Upstash endpoint/);
    expect(requests).toEqual([]);
  });

  test('act() needs an endpoint, a key, an action and, for a set, a value', async () => {
    const { adapter } = recording(() => new Response('unused'));

    await expect(adapter.act?.({ action: 'get', key: 'k' })).rejects.toThrow(
      /cache act\(\) needs an endpoint/,
    );
    await expect(adapter.act?.({ endpoint: ENDPOINT, action: 'get' })).rejects.toThrow(
      /cache act\(\) needs a key/,
    );
    await expect(adapter.act?.({ endpoint: ENDPOINT, key: 'k' })).rejects.toThrow(
      /cache act\(\) needs an action of set, get or delete/,
    );
    await expect(adapter.act?.({ endpoint: ENDPOINT, action: 'set', key: 'k' })).rejects.toThrow(
      /cache act\(\) needs a value for a set/,
    );
  });
});
