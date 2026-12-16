import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { D1DatabaseAdapter } from './cloudflare-d1.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const D1_OK = {
  cloudflareApiToken: 'fake-cloudflare-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

/** One D1 database as the list endpoint returns it, trimmed to the fields adapters read. */
const DATABASES = [
  {
    uuid: 'b9d4e8a1-2c3f-4d5e-8f90-1a2b3c4d5e6f',
    name: 'app',
    created_at: '2025-02-10T10:00:00Z',
    version: 'production',
    jurisdiction: 'default',
    num_tables: 12,
    file_size: 40960,
  },
  {
    uuid: 'c1e5f9b2-3d4a-5e6f-9a01-2b3c4d5e6f70',
    name: 'analytics',
    created_at: '2025-03-10T10:00:00Z',
    version: 'production',
    jurisdiction: 'eu',
    num_tables: 3,
    file_size: 8192,
  },
];

describe('D1DatabaseAdapter', () => {
  test('lists D1 databases with a Bearer token and follows the pages', async () => {
    const urls: string[] = [];
    const adapter = new D1DatabaseAdapter({
      credentials: credentials(D1_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const page = Number(new URL(url).searchParams.get('page'));
        return json({
          success: true,
          errors: [],
          messages: [],
          result: page === 1 ? DATABASES : [DATABASES[0]],
          result_info: { page, per_page: 100, count: 2, total_count: 3, total_pages: 2 },
        });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'b9d4e8a1-2c3f-4d5e-8f90-1a2b3c4d5e6f', kind: 'd1', name: 'app' },
        { id: 'c1e5f9b2-3d4a-5e6f-9a01-2b3c4d5e6f70', kind: 'd1', name: 'analytics' },
        { id: 'b9d4e8a1-2c3f-4d5e-8f90-1a2b3c4d5e6f', kind: 'd1', name: 'app' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/d1/database?page=1&per_page=100',
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/d1/database?page=2&per_page=100',
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('database');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new D1DatabaseAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-cloudflare-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "database": missing cloudflareAccountId/,
    );
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const adapter = new D1DatabaseAdapter({
      credentials: credentials(D1_OK),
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
      /Cloudflare D1 database list failed with 403 .*: 10000 Authentication error/,
    );
  });
});
