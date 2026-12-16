import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareQueuesQueueAdapter } from './cloudflare-queues.adapter';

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

describe('CloudflareQueuesQueueAdapter', () => {
  test('lists queues page by page until the last page', async () => {
    const urls: string[] = [];
    const adapter = new CloudflareQueuesQueueAdapter({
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
                {
                  queue_id: '0e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b',
                  queue_name: 'emails',
                  created_on: '2026-03-01T12:00:00Z',
                  modified_on: '2026-03-01T12:00:00Z',
                  consumers_total_count: 1,
                  producers_total_count: 2,
                },
              ],
              result_info: { page: 1, per_page: 1, count: 1, total_count: 2, total_pages: 2 },
            })
          : json({
              success: true,
              errors: [],
              messages: [],
              result: [
                {
                  queue_id: '1f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c',
                  queue_name: 'webhooks',
                  consumers_total_count: 0,
                  producers_total_count: 1,
                },
              ],
              result_info: { page: 2, per_page: 1, count: 1, total_count: 2, total_pages: 2 },
            });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '0e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b', kind: 'queue', name: 'emails' },
        { id: '1f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c', kind: 'queue', name: 'webhooks' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toHaveLength(2);
    expect(urls[1]).toEndWith('accounts/023e105f4ecef8ad9ca31a8372d0c353/queues?page=2');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareQueuesQueueAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "queue": missing cloudflareApiToken, cloudflareAccountId/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new CloudflareQueuesQueueAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () =>
        json(
          {
            success: false,
            errors: [{ code: 7003, message: 'No route for the URI' }],
            messages: [],
            result: null,
          },
          404,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Cloudflare Queues list failed with 404 .*: 7003 No route for the URI/,
    );
  });
});
