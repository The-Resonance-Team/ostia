import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { UpstashRedisCacheAdapter } from '../../src/capabilities/cache/upstash-redis.adapter';
import { UpstashQstashQueueAdapter } from '../../src/capabilities/queue/upstash-qstash.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeUpstash } from '../support/fakes/upstash';

// Two accounts of one Provider: each must see only its own resources.
const credentials = tableCredentials({
  default: { upstashEmail: 'dev@example.com', upstashApiKey: 'key-default' },
  work: { upstashEmail: 'ops@example.com', upstashApiKey: 'key-work' },
});

/** The REST host the adapter validates; the fake's fetch serves whatever host. */
const ENDPOINT = 'us1-merry-cat-32748.upstash.io';

describe('Upstash contract (Redis and QStash inventory)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeUpstash());
  });

  afterAll(() => {
    fake.stop();
  });

  test.each(['default', 'work'])('account %s lists its own Redis databases', async (account) => {
    const report = await new UpstashRedisCacheAdapter({ credentials, fetch: fake.fetch }).inventory(
      account,
    );

    expect(report.headroom).toBe('unknown');
    expect(report.resources.map((resource) => resource.kind)).toEqual(
      report.resources.map(() => 'redis-database'),
    );
    const names = report.resources.map((resource) => resource.name);
    if (account === 'default') expect(names).toEqual(['sessions', 'rate-limits']);
    else expect(names).toEqual(['jobs-cache']);
  });

  test.each(['default', 'work'])('account %s lists its own QStash users', async (account) => {
    const report = await new UpstashQstashQueueAdapter({
      credentials,
      fetch: fake.fetch,
    }).inventory(account);

    expect(report.headroom).toBe('unknown');
    expect(report.resources.map((resource) => resource.kind)).toEqual(
      report.resources.map(() => 'qstash-user'),
    );
    if (account === 'default') {
      expect(report.resources).toEqual([
        {
          id: '99a4c327-31f0-490f-a594-043ade84085a',
          kind: 'qstash-user',
          name: 'dev@example.com',
        },
      ]);
    } else {
      // No customer_id: the name falls back to the id.
      expect(report.resources).toEqual([
        {
          id: 'aa11bb22-3333-4444-8555-666677778888',
          kind: 'qstash-user',
          name: 'aa11bb22-3333-4444-8555-666677778888',
        },
      ]);
    }
  });

  test('a wrong Basic identity is a 401, not an empty list', async () => {
    const bad = tableCredentials({
      default: { upstashEmail: 'dev@example.com', upstashApiKey: 'nope' },
    });
    await expect(
      new UpstashRedisCacheAdapter({ credentials: bad, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401|Invalid credentials/u);
    await expect(
      new UpstashQstashQueueAdapter({ credentials: bad, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401|Invalid credentials/u);
  });
});

describe('Upstash contract (Redis REST data plane through act)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeUpstash());
  });

  afterAll(() => {
    fake.stop();
  });

  const cache = () => new UpstashRedisCacheAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])(
    'account %s runs set → get → del → get on its own keys',
    async (account) => {
      const key = `session:${account}`;

      const set = await cache().act(
        { endpoint: ENDPOINT, action: 'set', key, value: `cached-${account}` },
        account,
      );
      expect(set).toEqual({
        delivery: `${ENDPOINT}/${key}`,
        detail: { endpoint: ENDPOINT, key, action: 'set', result: 'OK' },
      });

      const got = await cache().act(
        { endpoint: `https://${ENDPOINT}/`, action: 'get', key },
        account,
      );
      expect(got.detail?.result).toBe(`cached-${account}`);

      // The other account's store never saw this key.
      const other = account === 'default' ? 'work' : 'default';
      const otherGet = await cache().act({ endpoint: ENDPOINT, action: 'get', key }, other);
      expect(otherGet.detail?.result).toBeNull();

      const deleted = await cache().act({ endpoint: ENDPOINT, action: 'delete', key }, account);
      expect(deleted.detail?.result).toBe(1);

      const after = await cache().act({ endpoint: ENDPOINT, action: 'get', key }, account);
      expect(after.detail?.result).toBeNull();
    },
  );

  test('a wrong REST token is a 401 from the data plane', async () => {
    const bad = tableCredentials({
      default: { upstashEmail: 'dev@example.com', upstashApiKey: 'nope' },
    });
    const adapter = new UpstashRedisCacheAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(adapter.act({ endpoint: ENDPOINT, action: 'get', key: 'k' })).rejects.toThrow(
      /401|WRONGPASS/u,
    );
  });

  test('a host that is not an Upstash endpoint is refused before any request', async () => {
    const before = fake.requests.length;
    await expect(
      cache().act({ endpoint: 'evil.example.com', action: 'get', key: 'k' }),
    ).rejects.toThrow(/needs an Upstash endpoint/u);
    expect(fake.requests.length).toBe(before);
  });
});
