import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { TursoDatabaseAdapter } from './turso.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const TURSO_OK = { tursoApiToken: 'fake-turso-token' };

const ORGANIZATIONS = [{ name: 'personal', slug: 'xiro', type: 'personal' }];

const DATABASES = {
  databases: [
    {
      Name: 'app',
      DbId: '0eb771dd-6906-11ee-8553-eaa7715aeaf2',
      Hostname: 'app-xiro.turso.io',
      group: 'default',
      primaryRegion: 'aws-us-east-1',
      block_reads: false,
      block_writes: false,
    },
    {
      Name: 'jobs',
      DbId: '1fc882ee-7a17-11ee-9664-fbb8826bfb03',
      Hostname: 'jobs-xiro.turso.io',
      group: 'default',
      primaryRegion: 'aws-us-east-1',
    },
  ],
};

const USAGE = {
  organization: {
    uuid: 'fa72ba58-7db3-436b-bcab-14b83eb1dd88',
    usage: {
      rows_read: 1000000000,
      rows_written: 25000000,
      databases: 500,
      storage_bytes: 9000000000,
    },
    databases: [{ uuid: '0eb771dd-6906-11ee-8553-eaa7715aeaf2' }],
  },
};

describe('TursoDatabaseAdapter', () => {
  test("lists each organization's databases and reads the database allowance", async () => {
    const urls: string[] = [];
    const adapter = new TursoDatabaseAdapter({
      credentials: credentials(TURSO_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.endsWith('/v1/organizations')) return json(ORGANIZATIONS);
        if (url.endsWith('/databases')) return json(DATABASES);
        if (url.endsWith('/usage')) return json(USAGE);
        return json({ error: 'not found' }, 404);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '0eb771dd-6906-11ee-8553-eaa7715aeaf2', kind: 'turso-database', name: 'app' },
        { id: '1fc882ee-7a17-11ee-9664-fbb8826bfb03', kind: 'turso-database', name: 'jobs' },
      ],
      // 2 of 500 databases used.
      headroom: 99,
    });
    expect(urls).toEqual([
      'https://api.turso.tech/v1/organizations',
      'https://api.turso.tech/v1/organizations/xiro/databases',
      'https://api.turso.tech/v1/organizations/xiro/usage',
    ]);
    expect(adapter.provider).toBe('turso');
    expect(adapter.capability).toBe('database');
  });

  test('an unavailable usage endpoint leaves headroom unknown, not a fake number', async () => {
    const adapter = new TursoDatabaseAdapter({
      credentials: credentials(TURSO_OK),
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/v1/organizations')) return json(ORGANIZATIONS);
        if (url.endsWith('/databases')) return json(DATABASES);
        return json({ error: 'forbidden' }, 403);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '0eb771dd-6906-11ee-8553-eaa7715aeaf2', kind: 'turso-database', name: 'app' },
        { id: '1fc882ee-7a17-11ee-9664-fbb8826bfb03', kind: 'turso-database', name: 'jobs' },
      ],
      headroom: 'unknown',
    });
  });

  test('one organization with unknown usage makes the headroom unknown, not a minimum over the rest', async () => {
    const adapter = new TursoDatabaseAdapter({
      credentials: credentials(TURSO_OK),
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith('/v1/organizations')) {
          return json([
            { name: 'personal', slug: 'xiro', type: 'personal' },
            { name: 'team', slug: 'hub', type: 'team' },
          ]);
        }
        if (url.endsWith('/databases')) return json(DATABASES);
        // Only the first organization's usage answers.
        if (url.endsWith('/xiro/usage')) return json(USAGE);
        return json({ error: 'forbidden' }, 403);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '0eb771dd-6906-11ee-8553-eaa7715aeaf2', kind: 'turso-database', name: 'app' },
        { id: '1fc882ee-7a17-11ee-9664-fbb8826bfb03', kind: 'turso-database', name: 'jobs' },
        { id: '0eb771dd-6906-11ee-8553-eaa7715aeaf2', kind: 'turso-database', name: 'app' },
        { id: '1fc882ee-7a17-11ee-9664-fbb8826bfb03', kind: 'turso-database', name: 'jobs' },
      ],
      headroom: 'unknown',
    });
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new TursoDatabaseAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /turso is not configured for "database": missing tursoApiToken/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new TursoDatabaseAdapter({
      credentials: credentials(TURSO_OK),
      fetch: async () => json({ error: 'unauthorized' }, 401),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Turso organization list failed with 401 .*: unauthorized/,
    );
  });
});
