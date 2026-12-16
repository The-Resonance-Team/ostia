import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { SupabaseDatabaseAdapter } from './supabase.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const SUPABASE_OK = {
  supabaseAccessToken: 'sbp_fake-access-token',
  supabaseProjectRef: 'abcdefghijklmnopqrst',
};

/** One project as the Management API returns it, trimmed to the fields adapters read. */
const PROJECTS = [
  {
    id: 'deprecated-project-id',
    ref: 'abcdefghijklmnopqrst',
    organization_id: 'deprecated-org-id',
    organization_slug: 'xiro',
    name: 'app',
    region: 'us-east-1',
    created_at: '2025-06-01T10:00:00Z',
    status: 'ACTIVE_HEALTHY',
    database: {
      host: 'db.abcdefghijklmnopqrst.supabase.co',
      version: '17.4.1.074',
      postgres_engine: '17',
      release_channel: 'ga',
    },
  },
  {
    id: 'deprecated-project-id-2',
    ref: 'zyxwvutsrqponmlkjihg',
    organization_id: 'deprecated-org-id',
    organization_slug: 'xiro',
    name: 'staging',
    region: 'eu-west-1',
    created_at: '2025-07-01T10:00:00Z',
    status: 'INACTIVE',
    database: {
      host: 'db.zyxwvutsrqponmlkjihg.supabase.co',
      version: '17.4.1.074',
      postgres_engine: '17',
      release_channel: 'ga',
    },
  },
];

describe('SupabaseDatabaseAdapter', () => {
  test('lists projects with a Bearer access token', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const adapter = new SupabaseDatabaseAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        });
        return json(PROJECTS);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'abcdefghijklmnopqrst', kind: 'supabase-project', name: 'app' },
        { id: 'zyxwvutsrqponmlkjihg', kind: 'supabase-project', name: 'staging' },
      ],
      headroom: 'unknown',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.supabase.com/v1/projects',
        authorization: 'Bearer sbp_fake-access-token',
      },
    ]);
    expect(adapter.provider).toBe('supabase');
    expect(adapter.capability).toBe('database');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new SupabaseDatabaseAdapter({
      credentials: credentials({ supabaseAccessToken: 'sbp_fake-access-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /supabase is not configured for "database": missing supabaseProjectRef/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new SupabaseDatabaseAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async () => json({ message: 'Forbidden' }, 403),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Supabase project list failed with 403 .*: Forbidden/,
    );
  });
});
