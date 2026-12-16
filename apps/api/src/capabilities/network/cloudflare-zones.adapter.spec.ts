import { describe, expect, test } from 'bun:test';
import { attachCloudflareAuth } from '../../credentials/cloudflare-auth';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareZonesNetworkAdapter } from './cloudflare-zones.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const CLOUDFLARE_OK = { cloudflareApiToken: 'fake-cloudflare-token' };

/** Zones as the list endpoint returns them, trimmed to the fields adapters read. */
const ZONES = [
  { id: '023e105f4ecef8ad9ca31a8372d0c353', name: 'example.com', status: 'active', type: 'full' },
  {
    id: '1b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e',
    name: 'example.dev',
    status: 'pending',
    type: 'partial',
  },
];

describe('CloudflareZonesNetworkAdapter', () => {
  test('lists DNS zones with a Bearer token and follows the pages', async () => {
    const urls: string[] = [];
    const adapter = new CloudflareZonesNetworkAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const page = Number(new URL(url).searchParams.get('page'));
        return json({
          success: true,
          errors: [],
          messages: [],
          result: page === 1 ? ZONES : [ZONES[0]],
          result_info: { page, per_page: 50, count: 2, total_count: 3, total_pages: 2 },
        });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '023e105f4ecef8ad9ca31a8372d0c353', kind: 'dns-zone', name: 'example.com' },
        { id: '1b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e', kind: 'dns-zone', name: 'example.dev' },
        { id: '023e105f4ecef8ad9ca31a8372d0c353', kind: 'dns-zone', name: 'example.com' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/zones?page=1&per_page=50',
      'https://api.cloudflare.com/client/v4/zones?page=2&per_page=50',
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('network');
  });

  test('filters zones to the selected account when the token covers multiple accounts', async () => {
    const id = 'a'.repeat(32);
    const adapter = new CloudflareZonesNetworkAdapter({
      credentials: credentials({ ...CLOUDFLARE_OK, cloudflareAccountId: id }),
      fetch: async (input) => {
        expect(new URL(input).searchParams.get('account.id')).toBe(id);
        return json({ success: true, result: ZONES, result_info: { total_pages: 1 } });
      },
    });
    expect((await adapter.inventory('selected')).resources).toHaveLength(2);
  });

  test('unions partially scoped zone lists and keeps the highest ranked result on duplicates', async () => {
    const id = 'a'.repeat(32);
    const fields = { ...CLOUDFLARE_OK, cloudflareAccountId: id };
    attachCloudflareAuth(fields, 'cloudflareApiToken', [
      { value: 'main-token' },
      { value: 'extra-token' },
    ]);
    const adapter = new CloudflareZonesNetworkAdapter({
      credentials: credentials(fields),
      fetch: async (input, init) => {
        expect(new URL(input).searchParams.get('account.id')).toBe(id);
        const main = new Headers(init?.headers).get('authorization') === 'Bearer main-token';
        return json({
          success: true,
          result: main ? [ZONES[0]] : [{ ...ZONES[0], name: 'old.example.com' }, ZONES[1]],
          result_info: { total_pages: 1 },
        });
      },
    });
    expect((await adapter.inventory('selected')).resources.map(({ name }) => name)).toEqual([
      'example.com',
      'example.dev',
    ]);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareZonesNetworkAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "network": missing cloudflareApiToken/,
    );
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const adapter = new CloudflareZonesNetworkAdapter({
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
      /Cloudflare zone list failed with 403 .*: 10000 Authentication error/,
    );
  });
});
