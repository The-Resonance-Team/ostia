import { describe, expect, test } from 'bun:test';
import { PROVIDER_NAMES } from '@ostia/contracts';
import { enabledProviderRegistrations, PROVIDER_REGISTRATIONS } from './registered-providers';

describe('enabledProviderRegistrations', () => {
  test('every Provider is registered by default', () => {
    expect(PROVIDER_REGISTRATIONS.map(({ name }) => name)).toEqual([...PROVIDER_NAMES]);
    expect(enabledProviderRegistrations({})).toEqual([...PROVIDER_REGISTRATIONS]);
  });

  test('OSTIA_PROVIDERS narrows the composition root', () => {
    const selected = enabledProviderRegistrations({ OSTIA_PROVIDERS: 'cloudflare, firecrawl' });
    expect(selected.map(({ name }) => name)).toEqual(['cloudflare', 'firecrawl']);
  });

  test('an unknown name fails loudly', () => {
    expect(() =>
      enabledProviderRegistrations({ OSTIA_PROVIDERS: 'cloudflare,not-a-provider' }),
    ).toThrow('Unknown Provider "not-a-provider" in OSTIA_PROVIDERS');
  });
});
