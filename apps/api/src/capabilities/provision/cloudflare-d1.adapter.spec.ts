import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { CloudflareD1ProvisionAdapter } from './cloudflare-d1.adapter';
import type { FetchLike } from '../http';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type Call = { url: string; method: string; body: string | undefined };

/** A fetch stub that records each call and answers with one fixed response. */
function recording(response: () => Response): { calls: Call[]; fetch: FetchLike } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return response();
    },
  };
}

const CLOUDFLARE_OK = {
  cloudflareApiToken: 'fake-cloudflare-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

const DATABASE_UUID = 'b9d4e8a1-2c3f-4d5e-8f90-1a2b3c4d5e6f';

describe('CloudflareD1ProvisionAdapter', () => {
  test('creates a D1 database with the account endpoint and a name body', async () => {
    const { calls, fetch } = recording(() =>
      json({
        success: true,
        errors: [],
        messages: [],
        result: { uuid: DATABASE_UUID, name: 'app-db', created_at: '2025-02-10T10:00:00Z' },
      }),
    );
    const adapter = new CloudflareD1ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(
      await adapter.provision({ action: 'create', kind: 'd1-database', name: 'app-db' }),
    ).toEqual({
      kind: 'd1-database',
      name: 'app-db',
      resourceId: DATABASE_UUID,
      action: 'create',
    });
    expect(calls).toEqual([
      {
        url: 'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/d1/database',
        method: 'POST',
        body: JSON.stringify({ name: 'app-db' }),
      },
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('database');
  });

  test('destroys a D1 database by uuid with DELETE', async () => {
    const { calls, fetch } = recording(() =>
      json({ success: true, errors: [], messages: [], result: null }),
    );
    const adapter = new CloudflareD1ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    expect(
      await adapter.provision({ action: 'destroy', kind: 'd1-database', name: DATABASE_UUID }),
    ).toEqual({ kind: 'd1-database', name: DATABASE_UUID, action: 'destroy' });
    expect(calls).toEqual([
      {
        url: `https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/d1/database/${DATABASE_UUID}`,
        method: 'DELETE',
        body: undefined,
      },
    ]);
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const { fetch } = recording(() =>
      json(
        {
          success: false,
          errors: [{ code: 10000, message: 'Authentication error' }],
          messages: [],
          result: null,
        },
        403,
      ),
    );
    const adapter = new CloudflareD1ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch,
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'd1-database', name: 'app-db' }),
    ).rejects.toThrow(
      /Cloudflare D1 database create failed with 403 .*: 10000 Authentication error/,
    );
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new CloudflareD1ProvisionAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-cloudflare-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'd1-database', name: 'app-db' }),
    ).rejects.toThrow(/cloudflare is not configured for "database": missing cloudflareAccountId/);
  });

  test('a kind this adapter does not own is rejected before the network', async () => {
    const adapter = new CloudflareD1ProvisionAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'r2-bucket', name: 'media' }),
    ).rejects.toThrow(/cloudflare does not provision kind "r2-bucket" for "database"/);
  });
});
