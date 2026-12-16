import { describe, expect, test } from 'bun:test';
import { manageKeysHref, newKeyHref } from './access-key-links';
import { providerDetailHref, providerDetailPath, providerDirectoryHref } from './control-links';
import { routes } from './routes';

describe('the URL contract matches the ported links', () => {
  test('provider directory and detail', () => {
    expect(routes.providers).toBe(providerDirectoryHref);
    expect(routes.provider('cloudflare')).toBe(providerDetailPath('cloudflare'));
    expect(routes.provider('oracle-cloud')).toBe(providerDetailHref('oracle-cloud'));
  });

  test('access keys', () => {
    expect(routes.manageKeys).toBe(manageKeysHref);
    expect(routes.newKey).toBe(newKeyHref);
  });
});
