import { describe, expect, test } from 'bun:test';
import { FIRECRAWL_CONSERVATIVE_POOL, firecrawlPoolScope, readFirecrawlApiKey } from './scope';

describe('Firecrawl pool scope', () => {
  test('without upstream team evidence every credential shares one pool', () => {
    const first = firecrawlPoolScope();
    const second = firecrawlPoolScope({ planWindow: { startsAt: 'a', endsAt: 'b' } });
    expect(first.scope).toBe(FIRECRAWL_CONSERVATIVE_POOL);
    expect(second.scope).toBe(first.scope);
    expect(first.shared).toBe(true);
  });

  test('a team id without a verified separate entitlement still shares the pool', () => {
    expect(firecrawlPoolScope({ teamId: 'team-a' }).scope).toBe(FIRECRAWL_CONSERVATIVE_POOL);
    expect(firecrawlPoolScope({ teamId: 'team-a', verifiedSeparateEntitlement: false }).scope).toBe(
      FIRECRAWL_CONSERVATIVE_POOL,
    );
  });

  test('only verified upstream evidence of a separate allowance splits the pool', () => {
    const separate = firecrawlPoolScope({
      teamId: 'team-a',
      verifiedSeparateEntitlement: true,
    });
    expect(separate.scope).toBe('firecrawl:team:team-a');
    expect(separate).not.toBe(
      firecrawlPoolScope({ teamId: 'team-b', verifiedSeparateEntitlement: true }),
    );
    expect(firecrawlPoolScope({ teamId: 'bad id', verifiedSeparateEntitlement: true }).scope).toBe(
      FIRECRAWL_CONSERVATIVE_POOL,
    );
  });

  test('a key is read but never echoed', () => {
    expect(readFirecrawlApiKey('  fc-fixture-key-123  ')).toBe('fc-fixture-key-123');
    expect(() => readFirecrawlApiKey('short')).toThrow(/Firecrawl API key/u);
    expect(() => readFirecrawlApiKey(42)).toThrow(/Firecrawl API key/u);
  });
});
