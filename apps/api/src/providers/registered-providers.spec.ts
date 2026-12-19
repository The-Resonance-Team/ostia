import { describe, expect, test } from 'bun:test';
import { DISABLED_PROVIDER_NAMES, PROVIDER_NAMES } from '@ostia/contracts';
import { activeProviderNames } from './provider';
import { enabledProviderRegistrations, PROVIDER_REGISTRATIONS } from './registered-providers';

const disabled = new Set<string>(DISABLED_PROVIDER_NAMES);
const servedNames = PROVIDER_NAMES.filter((name) => !disabled.has(name));

describe('enabledProviderRegistrations', () => {
  test('every served Provider is registered by default', () => {
    expect(PROVIDER_REGISTRATIONS.map(({ name }) => name)).toEqual(servedNames);
    expect(enabledProviderRegistrations({})).toEqual([...PROVIDER_REGISTRATIONS]);
  });

  test('a temporarily disabled Provider is not active and cannot be selected', () => {
    expect(activeProviderNames).toContain('cloudflare');
    expect(activeProviderNames).not.toContain('oracle-cloud');
    expect(() => enabledProviderRegistrations({ OSTIA_PROVIDERS: 'oracle-cloud' })).toThrow(
      'Provider "oracle-cloud" is temporarily disabled',
    );
    expect(() =>
      enabledProviderRegistrations({ OSTIA_PROVIDERS: 'cloudflare,oracle-cloud' }),
    ).toThrow('Provider "oracle-cloud" is temporarily disabled');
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
