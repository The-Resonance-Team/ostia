import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareR2StorageAdapter } from './cloudflare-r2.adapter';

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

describe('CloudflareR2StorageAdapter', () => {
  test('lists R2 buckets with a Bearer token and follows the cursor', async () => {
    const urls: string[] = [];
    const adapter = new CloudflareR2StorageAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const cursor = new URL(url).searchParams.get('cursor');
        return cursor === null
          ? json({
              success: true,
              errors: [],
              messages: [],
              result: {
                buckets: [
                  {
                    name: 'media',
                    creation_date: '2026-01-05T10:00:00Z',
                    jurisdiction: 'default',
                    location: 'apac',
                    storage_class: 'Standard',
                  },
                ],
              },
              result_info: { cursor: 'next-page', per_page: 20, total_count: 2 },
            })
          : json({
              success: true,
              errors: [],
              messages: [],
              result: {
                buckets: [{ name: 'backups', jurisdiction: 'default', storage_class: 'Standard' }],
              },
              result_info: { per_page: 20, total_count: 2 },
            });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'media', kind: 'r2-bucket', name: 'media' },
        { id: 'backups', kind: 'r2-bucket', name: 'backups' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/r2/buckets',
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/r2/buckets?cursor=next-page',
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('storage');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareR2StorageAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "storage": missing cloudflareAccountId/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new CloudflareR2StorageAdapter({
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
      /Cloudflare R2 bucket list failed with 403 .*: 10000 Authentication error/,
    );
  });
});
