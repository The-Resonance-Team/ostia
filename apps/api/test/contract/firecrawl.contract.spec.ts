import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { FirecrawlSearchAdapter } from '../../src/capabilities/search/firecrawl-search.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeFirecrawl } from '../support/fakes/firecrawl';

// Two accounts of one Provider: each key must see only its own team's credits.
const credentials = tableCredentials({
  default: { firecrawlApiKey: 'key-default' },
  work: { firecrawlApiKey: 'key-work' },
});

describe('Firecrawl contract (inventory + act, two accounts)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeFirecrawl());
  });

  afterAll(() => {
    fake.stop();
  });

  const adapter = () => new FirecrawlSearchAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])(
    'account %s sees its own team account and credits',
    async (account) => {
      const report = await adapter().inventory(account);
      expect(report.resources).toMatchObject([
        { id: 'team', kind: 'firecrawl-account', name: 'Firecrawl team' },
      ]);
      // Headroom is the percentage of the plan left: default 125000/500000, work 40/100.
      expect(report.headroom).toBe(account === 'default' ? 25 : 40);
    },
  );

  test('act runs a search and its results move the account credit headroom', async () => {
    const result = await adapter().act({ query: 'bun sqlite', limit: 3 }, 'work');
    expect(result.delivery).toBeString();
    expect(result.detail).toEqual({
      count: 3,
      ids: [
        'https://example.dev/bun%20sqlite/1',
        'https://example.dev/bun%20sqlite/2',
        'https://example.dev/bun%20sqlite/3',
      ],
      results: [
        { url: 'https://example.dev/bun%20sqlite/1', title: 'Result 1' },
        { url: 'https://example.dev/bun%20sqlite/2', title: 'Result 2' },
        { url: 'https://example.dev/bun%20sqlite/3', title: 'Result 3' },
      ],
      creditsUsed: 3,
    });

    // Three credits spent of the work team's 100-credit plan: 37 left, not 40.
    expect((await adapter().inventory('work')).headroom).toBe(37);
    // The other account's credits are untouched.
    expect((await adapter().inventory('default')).headroom).toBe(25);
  });

  test('act without a query is a clear error and never touches the network', async () => {
    const before = fake.requests.length;
    await expect(adapter().act({ query: '  ' })).rejects.toThrow(/needs a non-empty query/u);
    expect(fake.requests.length).toBe(before);
  });

  test('a wrong key is a 401 for both inventory and act', async () => {
    const bad = tableCredentials({ default: { firecrawlApiKey: 'nope' } });
    const wrong = new FirecrawlSearchAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(wrong.inventory()).rejects.toThrow(/401/u);
    await expect(wrong.act({ query: 'hello' })).rejects.toThrow(/401/u);
  });
});
