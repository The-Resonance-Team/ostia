import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { SupabaseBucketsStorageAdapter } from './supabase-buckets.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

const SUPABASE_OK = { supabaseAccessToken: 'sbp_fake', supabaseProjectRef: 'abcdefghijklmnop' };

describe('SupabaseBucketsStorageAdapter', () => {
  test('lists storage buckets with a Bearer token', async () => {
    let requested: { url: string; authorization: string | null } | undefined;
    const adapter = new SupabaseBucketsStorageAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async (input, init) => {
        requested = {
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        };
        return new Response(
          JSON.stringify([
            {
              id: 'avatars',
              name: 'avatars',
              public: true,
              owner: '',
              created_at: '2026-02-01T08:30:00Z',
              updated_at: '2026-02-01T08:30:00Z',
            },
            {
              id: 'documents',
              name: 'documents',
              public: false,
              owner: 'service_role',
              created_at: '2026-02-02T09:00:00Z',
              updated_at: '2026-02-02T09:00:00Z',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'avatars', kind: 'storage-bucket', name: 'avatars' },
        { id: 'documents', kind: 'storage-bucket', name: 'documents' },
      ],
      headroom: 'unknown',
    });
    expect(requested).toEqual({
      url: 'https://api.supabase.com/v1/projects/abcdefghijklmnop/storage/buckets',
      authorization: 'Bearer sbp_fake',
    });
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new SupabaseBucketsStorageAdapter({
      credentials: credentials({ supabaseProjectRef: 'abcdefghijklmnop' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /supabase is not configured for "storage": missing supabaseAccessToken/,
    );
  });

  test('provisionConfigured is false when required credentials are missing', () => {
    const adapter = new SupabaseBucketsStorageAdapter({
      credentials: credentials({ supabaseProjectRef: 'abcdefghijklmnop' }),
    });

    expect(adapter.provisionConfigured('default')).toBe(false);
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new SupabaseBucketsStorageAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async () =>
        new Response(JSON.stringify({ message: 'Unauthorized to access project' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Supabase storage bucket list failed with 403 .*: Unauthorized to access project/,
    );
  });
});
