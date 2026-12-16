import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { NeonDatabaseAdapter } from './neon.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const NEON_OK = { neonApiKey: 'fake-neon-key' };

describe('NeonDatabaseAdapter', () => {
  test('lists every project page with a Bearer token', async () => {
    const urls: string[] = [];
    const adapter = new NeonDatabaseAdapter({
      credentials: credentials(NEON_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const cursor = new URL(url).searchParams.get('cursor');
        return cursor === null
          ? json({
              projects: [
                {
                  id: 'shiny-wind-028834',
                  name: 'app',
                  platform_id: 'aws',
                  region_id: 'aws-us-east-2',
                  pg_version: 17,
                  org_id: 'org-spring-garden-12345',
                  created_at: '2025-01-15T10:30:00Z',
                },
              ],
              pagination: { cursor: 'gentle-river-202020' },
            })
          : json({
              projects: [
                {
                  id: 'winter-boat-259881',
                  name: 'staging',
                  platform_id: 'aws',
                  region_id: 'aws-us-east-2',
                  pg_version: 17,
                  org_id: 'org-spring-garden-12345',
                },
              ],
              pagination: {},
            });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'shiny-wind-028834', kind: 'neon-project', name: 'app' },
        { id: 'winter-boat-259881', kind: 'neon-project', name: 'staging' },
      ],
      headroom: 'unknown',
    });
    expect(urls).toEqual([
      'https://console.neon.tech/api/v2/projects?limit=400',
      'https://console.neon.tech/api/v2/projects?limit=400&cursor=gentle-river-202020',
    ]);
    expect(adapter.provider).toBe('neon');
    expect(adapter.capability).toBe('database');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new NeonDatabaseAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /neon is not configured for "database": missing neonApiKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new NeonDatabaseAdapter({
      credentials: credentials(NEON_OK),
      fetch: async () => json({ code: 'UNAUTHORIZED', message: 'invalid api key' }, 401),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Neon project list failed with 401 .*: invalid api key/,
    );
  });
});
