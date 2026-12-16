import { describe, expect, test } from 'bun:test';
import { workspaceQueryKeys } from './query-keys';

describe('workspaceQueryKeys', () => {
  test('every key starts with the Workspace', () => {
    const keys = workspaceQueryKeys('beta');
    const entries = [
      keys.workspace(),
      keys.providers(),
      keys.provider('cloudflare'),
      keys.quotas(),
      keys.quotas('search'),
      keys.analytics({ from: 'a', to: 'b' }),
      keys.inventory({ provider: 'cloudflare', capability: 'storage' }),
      keys.settings(),
      keys.diagnostics(),
      keys.accessKeys(),
      keys.mcpAccess(),
    ];
    for (const key of entries) expect(key[0]).toBe('beta');
  });

  test('two Workspaces never share a key', () => {
    const beta = workspaceQueryKeys('beta');
    const gamma = workspaceQueryKeys('gamma');
    expect(beta.providers()).not.toEqual(gamma.providers());
    expect(beta.all).not.toEqual(gamma.all);
  });

  test('keeps the same shape in the local scope', () => {
    const local = workspaceQueryKeys(null);
    expect(local.scope).toBe('local');
    expect(local.providers()).toEqual(['local', 'providers']);
  });

  test('inventory keys separate provider, capability and account', () => {
    const keys = workspaceQueryKeys('beta');
    expect(
      keys.inventory({ provider: 'cloudflare', capability: 'storage', account: 'team' }),
    ).toEqual(['beta', 'inventory', 'cloudflare', 'storage', 'team']);
    expect(keys.inventory({ provider: 'cloudflare', capability: 'storage' })).not.toEqual(
      keys.inventory({ provider: 'cloudflare', capability: 'storage', account: 'team' }),
    );
  });
});
