import { describe, expect, test } from 'bun:test';
import type { UpstashAccountDocument } from '../connection/account';
import type { UpstashFetch } from '../connection/http';
import { UpstashRedisActions } from './redis-actions';

const ENDPOINT = 'us1-merry-cat-32748.upstash.io';

const document = (withData = true): UpstashAccountDocument => ({
  account: 'apps',
  management: { email: 'operator@example.test', apiKey: 'api-key-fixture' },
  ...(withData ? { data: { endpoint: ENDPOINT, token: 'rest-token-fixture' } } : {}),
  scope: {},
});

describe('Upstash Redis actions', () => {
  test('without data credentials the command is refused', async () => {
    await expect(
      new UpstashRedisActions({}).act(document(false), {
        endpoint: ENDPOINT,
        action: 'get',
        key: 'k',
      }),
    ).rejects.toThrow('Connect the Redis REST URL and token before running a command.');
  });

  test('an endpoint the token does not belong to is refused before the request', async () => {
    let called = false;
    const fetch: UpstashFetch = async () => {
      called = true;
      return new Response('{}');
    };
    await expect(
      new UpstashRedisActions({ fetch }).act(document(), {
        endpoint: 'other-db.upstash.io',
        action: 'get',
        key: 'k',
      }),
    ).rejects.toThrow('The REST token belongs to');
    expect(called).toBe(false);
  });

  test('set sends the value as the body with the stored token', async () => {
    let seen: { url: string; body?: string; authorization: string } | undefined;
    const fetch: UpstashFetch = async (input, init) => {
      seen = {
        url: input,
        ...(init?.body === undefined ? {} : { body: String(init.body) }),
        authorization: new Headers(init?.headers).get('authorization') ?? '',
      };
      return new Response(JSON.stringify({ result: 'OK' }));
    };
    const result = await new UpstashRedisActions({ fetch }).act(document(), {
      action: 'set',
      key: 'greeting',
      value: 'hello',
    });
    expect(result).toEqual({
      endpoint: ENDPOINT,
      key: 'greeting',
      action: 'set',
      result: 'OK',
      delivery: `${ENDPOINT}/greeting`,
    });
    expect(seen).toEqual({
      url: `https://${ENDPOINT}/set/greeting`,
      body: 'hello',
      authorization: 'Bearer rest-token-fixture',
    });
  });

  test('delete is a POST on the del path and a get is a GET returning its value', async () => {
    const seen: { path: string; method?: string }[] = [];
    const fetch: UpstashFetch = async (input, init) => {
      const path = new URL(input).pathname;
      seen.push({ path, method: init?.method });
      return new Response(JSON.stringify({ result: path.startsWith('/del/') ? 1 : 'value' }));
    };
    const actions = new UpstashRedisActions({ fetch });
    expect((await actions.act(document(), { action: 'delete', key: 'k' })).result).toBe(1);
    expect((await actions.act(document(), { action: 'get', key: 'k' })).result).toBe('value');
    expect(seen).toEqual([
      { path: '/del/k', method: 'POST' },
      { path: '/get/k', method: 'GET' },
    ]);
  });
});
