import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { SupabaseEdgeFunctionsAdapter } from './supabase-edge-functions.adapter';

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

/** Edge functions as the Management API returns them, trimmed to the fields adapters read. */
const FUNCTIONS = [
  {
    id: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
    slug: 'hello-world',
    name: 'hello-world',
    status: 'ACTIVE',
    version: 4,
    created_at: 1735689600000,
    updated_at: 1748736000000,
  },
  {
    id: '2b3c4d5e-6f7a-8b9c-0d1e-2f3a4b5c6d7e',
    slug: 'stripe-webhook',
    name: 'stripe-webhook',
    status: 'ACTIVE',
    version: 2,
    created_at: 1735776000000,
    updated_at: 1748822400000,
  },
];

describe('SupabaseEdgeFunctionsAdapter', () => {
  test('lists edge functions with a Bearer access token and the project path', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const adapter = new SupabaseEdgeFunctionsAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        });
        return json(FUNCTIONS);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        {
          id: '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
          kind: 'edge-function',
          name: 'hello-world',
        },
        {
          id: '2b3c4d5e-6f7a-8b9c-0d1e-2f3a4b5c6d7e',
          kind: 'edge-function',
          name: 'stripe-webhook',
        },
      ],
      headroom: 'unknown',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.supabase.com/v1/projects/abcdefghijklmnopqrst/functions',
        authorization: 'Bearer sbp_fake-access-token',
      },
    ]);
    expect(adapter.provider).toBe('supabase');
    expect(adapter.capability).toBe('compute');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new SupabaseEdgeFunctionsAdapter({
      credentials: credentials({ supabaseAccessToken: 'sbp_fake-access-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /supabase is not configured for "compute": missing supabaseProjectRef/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new SupabaseEdgeFunctionsAdapter({
      credentials: credentials(SUPABASE_OK),
      fetch: async () => json({ message: 'Forbidden' }, 403),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Supabase edge function list failed with 403 .*: Forbidden/,
    );
  });
});
