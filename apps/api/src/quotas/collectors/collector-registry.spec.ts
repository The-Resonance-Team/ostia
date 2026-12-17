import { describe, expect, test } from 'bun:test';
import { CollectorRegistry } from './collector-registry';

describe('CollectorRegistry', () => {
  test('every measured Provider has one collector', () => {
    const registry = new CollectorRegistry();
    expect(
      registry
        .list()
        .map(({ provider }) => provider)
        .sort(),
    ).toEqual(['context7', 'firecrawl', 'resend', 'upstash']);
  });

  test('find is by Provider and Capability', () => {
    const registry = new CollectorRegistry();
    expect(registry.find('firecrawl', 'search')?.fields).toContain('firecrawlApiKey');
    expect(registry.find('neon', 'database')).toBeUndefined();
  });

  test('a second collector for one pair is refused', () => {
    const registry = new CollectorRegistry();
    const existing = registry.list()[0]!;
    expect(() => registry.register(existing)).toThrow('already registered');
  });
});
