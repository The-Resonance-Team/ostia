import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Context7AiAdapter } from '../../src/capabilities/ai/context7-ai.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeContext7 } from '../support/fakes/context7';

// Two accounts of one Provider: each key must see only its own teamspaces and usage.
const credentials = tableCredentials({
  default: { context7ApiKey: 'key-default' },
  work: { context7ApiKey: 'key-work' },
});

describe('Context7 contract (inventory, two accounts)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeContext7());
  });

  afterAll(() => {
    fake.stop();
  });

  const adapter = () => new Context7AiAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s sees its own teamspaces', async (account) => {
    const report = await adapter().inventory(account);
    const names = report.resources.map((resource) => resource.name);
    if (account === 'default') {
      expect(names).toEqual(['Xiro', 'Personal']);
      // 412 of 1000 requests used.
      expect(report.headroom).toBe(58);
    } else {
      expect(names).toEqual(['Acme Engineering']);
      // 900 of 1000 requests used.
      expect(report.headroom).toBe(10);
    }
    expect(report.resources.every((resource) => resource.kind === 'context7-account')).toBe(true);
  });

  test('a wrong key is a 401, not an empty list', async () => {
    const bad = tableCredentials({ default: { context7ApiKey: 'nope' } });
    const wrong = new Context7AiAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(wrong.inventory()).rejects.toThrow(/401/u);
  });

  test('an unavailable usage endpoint leaves headroom unknown, not a fake number', async () => {
    // The fake serves usage; fail only that call to prove the teamspace list still answers.
    const flaky = new Context7AiAdapter({
      credentials,
      fetch: (input, init) =>
        String(input).endsWith('/v2/usage')
          ? Promise.resolve(new Response('{}', { status: 429 }))
          : fake.fetch(input, init),
    });
    const report = await flaky.inventory('default');
    expect(report.resources).toHaveLength(2);
    expect(report.headroom).toBe('unknown');
  });
});
