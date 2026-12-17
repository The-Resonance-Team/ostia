import { describe, expect, test } from 'bun:test';
import type { SupabaseAccountDocument } from '../account';
import { SupabaseConnectionError } from '../errors';
import { SupabaseActions } from './actions';

const document: SupabaseAccountDocument = {
  account: 'apps',
  accessToken: 'sbp_fixture_access_token',
  storageServiceKey: 'sbp_fixture_storage_service_key',
  scope: { projectRef: 'abcdefghijklmnopqrst' },
};

describe('SupabaseActions', () => {
  test('object and function actions stay unsupported with a reason', async () => {
    const actions = new SupabaseActions();
    for (const action of [
      'read-object',
      'write-object',
      'delete-object',
      'invoke-function',
    ] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
  });

  test('creating a bucket needs the storage service key', async () => {
    const actions = new SupabaseActions();
    await expect(
      actions.act(
        { ...document, storageServiceKey: undefined },
        { action: 'create-bucket', bucket: 'assets' },
      ),
    ).rejects.toThrow(SupabaseConnectionError);
  });

  test('creating a bucket posts to the project data plane with the service key', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const actions = new SupabaseActions({
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response('{}', { status: 200 });
      },
    });
    expect(
      await actions.act(document, { action: 'create-bucket', bucket: 'assets' }),
    ).toMatchObject({ supported: true, detail: { bucket: 'assets', status: 200 } });
    expect(calls[0]?.url).toBe('https://abcdefghijklmnopqrst.supabase.co/storage/v1/bucket');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(new Headers(calls[0]?.init?.headers).get('apikey')).toBe(
      'sbp_fixture_storage_service_key',
    );
  });

  test('deleting an absent bucket is already the requested state', async () => {
    const actions = new SupabaseActions({
      fetch: async () => new Response(JSON.stringify({ message: 'not found' }), { status: 404 }),
    });
    expect(await actions.act(document, { action: 'delete-bucket', bucket: 'gone' })).toMatchObject({
      supported: true,
      detail: { bucket: 'gone', alreadyAbsent: true },
    });
  });

  test('a malformed project reference is refused before a request', async () => {
    const actions = new SupabaseActions({
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });
    await expect(
      actions.act(
        { ...document, scope: { projectRef: 'bad-ref' } },
        { action: 'create-bucket', bucket: 'assets' },
      ),
    ).rejects.toThrow(/Invalid Supabase project reference/u);
  });
});
