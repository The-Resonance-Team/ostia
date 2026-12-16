import { describe, expect, test } from 'bun:test';
import type { ProviderAccess } from './provider-access';
import { ProviderRegistry } from './provider-registry';
import { defineProvider } from './provider-registration';

class FakeAccess implements ProviderAccess {
  constructor(private readonly answers: Record<string, ReturnType<ProviderAccess['facts']>>) {}
  facts(provider: string): ReturnType<ProviderAccess['facts']> {
    return this.answers[provider] ?? { configured: false, rejected: false, readyCapabilities: [] };
  }
}

const cloudflare = defineProvider({ name: 'cloudflare' });
const firecrawl = defineProvider({ name: 'firecrawl' });

describe('ProviderRegistry', () => {
  test('the directory is exactly the registrations, in order', () => {
    const registry = new ProviderRegistry([cloudflare, firecrawl]);
    expect(registry.inventory().map(({ name }) => name)).toEqual(['cloudflare', 'firecrawl']);
  });

  test('toggling a Provider off removes it from the directory', () => {
    const on = new ProviderRegistry([cloudflare, firecrawl]);
    const off = new ProviderRegistry([cloudflare]);
    expect(on.inventory().map(({ name }) => name)).toContain('firecrawl');
    expect(off.inventory().map(({ name }) => name)).toEqual(['cloudflare']);
    expect(off.capabilitiesOf('firecrawl')).toEqual([]);
    expect(off.stateOf('firecrawl')).toBeUndefined();
  });

  test('no registrations is an empty directory, not an error', () => {
    expect(new ProviderRegistry([]).inventory()).toEqual([]);
  });

  test('Credential facts decide each state', () => {
    const registry = new ProviderRegistry(
      [cloudflare, firecrawl],
      new FakeAccess({
        cloudflare: {
          configured: true,
          rejected: false,
          readyCapabilities: [cloudflare.capabilities[0]],
        },
        firecrawl: { configured: true, rejected: true, readyCapabilities: [] },
      }),
    );
    const byState = Object.fromEntries(
      registry.inventory().map(({ name, state }) => [name, state]),
    );
    expect(byState).toEqual({ cloudflare: 'partial', firecrawl: 'unauthorized' });
  });

  test('the capability list comes from the registration', () => {
    const registry = new ProviderRegistry([cloudflare]);
    expect(registry.capabilitiesOf('cloudflare')).toEqual(cloudflare.capabilities);
  });
});
