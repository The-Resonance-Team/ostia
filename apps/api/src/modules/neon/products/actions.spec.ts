import { describe, expect, test } from 'bun:test';
import type { NeonAccountDocument } from '../account';
import { NeonConnectionError } from '../errors';
import { NeonActions } from './actions';

const document: NeonAccountDocument = {
  account: 'apps',
  apiKey: 'napi_fixture_key',
  scope: { projectId: 'shiny-wind-028834' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('NeonActions', () => {
  test('query and execute stay unsupported with a reason', async () => {
    const actions = new NeonActions();
    for (const action of ['query', 'execute'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
  });

  test('list-branches reads the scoped project', async () => {
    const urls: string[] = [];
    const actions = new NeonActions({
      fetch: async (input) => {
        urls.push(String(input));
        return json({ branches: [{ id: 'br-1', name: 'main', primary: true }] });
      },
    });
    const result = await actions.act(document, { action: 'list-branches' });
    expect(result).toMatchObject({
      action: 'list-branches',
      supported: true,
      detail: { projectId: 'shiny-wind-028834', branches: [{ id: 'br-1', primary: true }] },
    });
    expect(urls).toEqual(['https://console.neon.tech/api/v2/projects/shiny-wind-028834/branches']);
  });

  test('list-branches without a project is refused before a request', async () => {
    const actions = new NeonActions({
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });
    await expect(
      actions.act({ ...document, scope: {} }, { action: 'list-branches' }),
    ).rejects.toThrow(NeonConnectionError);
  });
});
