import { describe, expect, test } from 'bun:test';
import { Test } from '@nestjs/testing';
import type { ProviderAccess } from './provider-access';
import { ProviderRegistry } from './provider-registry';
import { defineProvider } from './provider-registration';
import { ProvidersModule } from './providers.module';

const access: ProviderAccess = {
  facts: () => ({ configured: true, rejected: false, readyCapabilities: ['search'] }),
};

describe('ProvidersModule', () => {
  test('registers the Providers it is given, not the catalog', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ProvidersModule.forRoot({ registrations: [defineProvider({ name: 'firecrawl' })], access }),
      ],
    }).compile();
    const registry = module.get(ProviderRegistry);
    const directory = registry.inventory();
    expect(directory.map(({ name }) => name)).toEqual(['firecrawl']);
    expect(directory[0]).toMatchObject({ configured: true, state: 'partial' });
    await module.close();
  });
});
