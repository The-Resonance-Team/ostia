import { describe, expect, test } from 'bun:test';
import type { AtlasAccountDocument } from '../account';
import { AtlasConnectionError } from '../errors';
import { AtlasActions } from './actions';

const document: AtlasAccountDocument = {
  account: 'apps',
  publicKey: 'fixture-public',
  privateKey: 'fixture-private',
  scope: {},
};

describe('AtlasActions', () => {
  test('query and execute stay unsupported with a reason', async () => {
    const actions = new AtlasActions();
    for (const action of ['query', 'execute'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
  });

  test('an unknown action is refused', async () => {
    const actions = new AtlasActions();
    await expect(actions.act(document, { action: 'insert' as never })).rejects.toThrow(
      AtlasConnectionError,
    );
  });
});
