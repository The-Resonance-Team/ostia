import { describe, expect, test } from 'bun:test';
import { isUpstashAmbiguousFailure, isUpstashPermissionRejection, UpstashApiError } from './errors';
import { upstashDataCommand, upstashManagementJson, type UpstashFetch } from './http';

const base = {
  fetchImpl: (async () => new Response('{}')) as UpstashFetch,
  email: 'operator@example.test',
  apiKey: 'api-key-fixture',
  operation: 'Upstash operation',
  service: 'redis',
};

async function managementFailure(
  fetchImpl: UpstashFetch,
  timeoutMs?: number,
): Promise<UpstashApiError> {
  try {
    await upstashManagementJson({
      ...base,
      fetchImpl,
      url: 'https://api.upstash.com/v2/redis/databases',
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  } catch (error) {
    return error as UpstashApiError;
  }
  throw new Error('the request should have failed');
}

describe('Upstash HTTP classification', () => {
  test('management requests use Basic auth over email:key', async () => {
    let authorization = '';
    const fetchImpl: UpstashFetch = async (_input, init) => {
      authorization = new Headers(init?.headers).get('authorization') ?? '';
      return new Response(JSON.stringify({ ok: true }));
    };
    const { value } = await upstashManagementJson<{ ok: boolean }>({
      ...base,
      fetchImpl,
      url: 'https://api.upstash.com/v2/redis/databases',
    });
    expect(value).toEqual({ ok: true });
    expect(authorization).toBe(
      `Basic ${Buffer.from('operator@example.test:api-key-fixture').toString('base64')}`,
    );
  });

  test('401 and 403 are rejections; 429 and 5xx are ambiguous', async () => {
    const answer = (status: number) => async () =>
      new Response(JSON.stringify({ error: 'upstream says no' }), { status });
    const unauthorized = await managementFailure(answer(401));
    expect(unauthorized.kind).toBe('unauthorized');
    expect(isUpstashPermissionRejection(unauthorized)).toBe(true);
    for (const status of [429, 500]) {
      const error = await managementFailure(answer(status));
      expect(isUpstashAmbiguousFailure(error)).toBe(true);
      expect(isUpstashPermissionRejection(error)).toBe(false);
    }
  });

  test('a timeout is ambiguous', async () => {
    const hanging: UpstashFetch = (_input, init) => {
      const signal = init?.signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    };
    const error = await managementFailure(hanging, 10);
    expect(error.kind).toBe('timeout');
    expect(isUpstashAmbiguousFailure(error)).toBe(true);
  });
});

describe('Upstash data plane', () => {
  const data = {
    fetchImpl: (async () => new Response('{}')) as UpstashFetch,
    endpoint: 'us1-merry-cat-32748.upstash.io',
    token: 'rest-token-fixture',
    path: 'get/key',
    command: 'GET',
    operation: 'Upstash Redis get',
    service: 'redis',
  };

  test('a non-Upstash endpoint is refused before the token is sent', async () => {
    let called = false;
    const fetchImpl: UpstashFetch = async () => {
      called = true;
      return new Response('{}');
    };
    await expect(
      upstashDataCommand({ ...data, fetchImpl, endpoint: 'example.com' }),
    ).rejects.toThrow('Upstash endpoint');
    expect(called).toBe(false);
  });

  test('the command carries the Bearer token to the Upstash host', async () => {
    let seen: { url: string; authorization: string; method?: string } | undefined;
    const fetchImpl: UpstashFetch = async (input, init) => {
      seen = {
        url: input,
        authorization: new Headers(init?.headers).get('authorization') ?? '',
        ...(init?.method === undefined ? {} : { method: init.method }),
      };
      return new Response(JSON.stringify({ result: 'value' }));
    };
    const answer = await upstashDataCommand<string>({ ...data, fetchImpl });
    expect(answer.result).toBe('value');
    expect(seen).toEqual({
      url: 'https://us1-merry-cat-32748.upstash.io/get/key',
      authorization: 'Bearer rest-token-fixture',
      method: 'GET',
    });
  });

  test('a 200 with an error field is an error, not a null result', async () => {
    const fetchImpl: UpstashFetch = async () =>
      new Response(JSON.stringify({ error: 'WRONGTYPE Operation against a key' }));
    await expect(upstashDataCommand({ ...data, fetchImpl })).rejects.toThrow(
      'WRONGTYPE Operation against a key',
    );
  });

  test('an HTTP error keeps its status', async () => {
    const fetchImpl: UpstashFetch = async () =>
      new Response(JSON.stringify({ error: 'slow down' }), { status: 429 });
    let error: UpstashApiError | undefined;
    try {
      await upstashDataCommand({ ...data, fetchImpl });
    } catch (caught) {
      error = caught as UpstashApiError;
    }
    expect(error?.kind).toBe('rate-limited');
    expect(error?.status).toBe(429);
  });
});
