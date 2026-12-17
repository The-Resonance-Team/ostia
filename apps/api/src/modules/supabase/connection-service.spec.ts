import { describe, expect, test } from 'bun:test';
import type { SupabaseAccountDocument } from './account';
import { SupabaseConnectionService } from './connection-service';
import { SupabaseConnectionError } from './errors';

const document: SupabaseAccountDocument = {
  account: 'apps',
  accessToken: 'sbp_fixture_access_token',
  storageServiceKey: 'sbp_fixture_storage_service_key',
  scope: { projectRef: 'abcdefghijklmnopqrst' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SupabaseConnectionService', () => {
  test('a first connect needs the project reference', () => {
    const service = new SupabaseConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        supabaseAccessToken: 'sbp_fixture_access_token',
      }),
    ).toThrow(SupabaseConnectionError);
  });

  test('connect keeps the storage key when omitted and clears it when empty', () => {
    const service = new SupabaseConnectionService();
    const kept = service.connect(document, {
      account: 'apps',
      supabaseAccessToken: 'sbp_next_token',
      supabaseProjectRef: 'abcdefghijklmnopqrst',
    });
    expect(kept.document.storageServiceKey).toBe('sbp_fixture_storage_service_key');
    const cleared = service.connect(document, {
      account: 'apps',
      supabaseAccessToken: 'sbp_next_token',
      supabaseProjectRef: 'abcdefghijklmnopqrst',
      supabaseStorageServiceKey: '',
    });
    expect(cleared.document.storageServiceKey).toBeUndefined();
    expect(cleared.status.storage).toEqual({ configured: false });
  });

  test('the project reference is validated as a host label', () => {
    const service = new SupabaseConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        supabaseAccessToken: 'sbp_fixture_access_token',
        supabaseProjectRef: 'not-a-ref',
      }),
    ).toThrow(SupabaseConnectionError);
  });

  test('verify proves the scoped project is visible', async () => {
    const service = new SupabaseConnectionService({
      fetch: async () =>
        json([
          { id: 'deprecated', ref: 'abcdefghijklmnopqrst', name: 'app', organization_slug: 'xiro' },
        ]),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('a project the token cannot see is a rejection', async () => {
    const service = new SupabaseConnectionService({
      fetch: async () => json([{ id: 'other', ref: 'zyxwvutsrqponmlkjihg', name: 'other' }]),
    });
    expect(await service.verify(document)).toMatchObject({ state: 'rejected' });
  });

  test('401 is a rejection; 429 and a timeout are unavailable', async () => {
    const unauthorized = new SupabaseConnectionService({
      fetch: async () => json({ message: 'Unauthorized' }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new SupabaseConnectionService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new SupabaseConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
