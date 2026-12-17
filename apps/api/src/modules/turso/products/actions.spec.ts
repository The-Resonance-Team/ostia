import { describe, expect, test } from 'bun:test';
import type { TursoAccountDocument } from '../account';
import { TursoConnectionError } from '../errors';
import { TursoActions } from './actions';

const document: TursoAccountDocument = {
  account: 'apps',
  apiToken: 'turso_fixture_platform_token',
  scope: {},
};

describe('TursoActions', () => {
  test('query and execute stay unsupported with a reason', async () => {
    const actions = new TursoActions();
    for (const action of ['query', 'execute'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
  });

  test('an unknown action is refused', async () => {
    const actions = new TursoActions();
    await expect(actions.act(document, { action: 'drop-everything' as never })).rejects.toThrow(
      TursoConnectionError,
    );
  });
});
