import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { UPSTASH_QSTASH_ENDPOINT, UpstashQstashQueueAdapter } from './upstash-qstash.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

const UPSTASH_OK = { upstashEmail: 'dev@example.com', upstashApiKey: 'fake-key' };

describe('UpstashQstashQueueAdapter', () => {
  test('lists QStash users with Basic auth from the email and API key', async () => {
    let requested: { url: string; authorization: string | null } | undefined;
    const adapter = new UpstashQstashQueueAdapter({
      credentials: credentials(UPSTASH_OK),
      fetch: async (input, init) => {
        requested = {
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        };
        return new Response(
          JSON.stringify([
            {
              customer_id: 'dev@example.com',
              id: '99a4c327-31f0-490f-a594-043ade84085a',
              token: 'secret-token',
              active: true,
              state: 'active',
              type: 'free',
              region: 'eu-central-1',
              max_requests_per_day: 1000,
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        {
          id: '99a4c327-31f0-490f-a594-043ade84085a',
          kind: 'qstash-user',
          name: 'dev@example.com',
        },
      ],
      headroom: 'unknown',
    });
    expect(requested?.url).toBe('https://api.upstash.com/v2/qstash/users');
    expect(UPSTASH_QSTASH_ENDPOINT).toBe(requested?.url ?? '');
    expect(requested?.authorization).toBe(
      `Basic ${Buffer.from('dev@example.com:fake-key').toString('base64')}`,
    );
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new UpstashQstashQueueAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /upstash is not configured for "queue": missing upstashEmail, upstashApiKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new UpstashQstashQueueAdapter({
      credentials: credentials(UPSTASH_OK),
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Invalid credentials' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Upstash QStash user list failed with 401 .*: Invalid credentials/,
    );
  });
});
