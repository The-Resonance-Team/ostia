import { describe, expect, test } from 'bun:test';
import type { ActInput } from '@ostia/contracts';
import { ProviderHttpError } from '../capabilities/http';
import type { AccountName } from '../credentials/credentials';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import type { CapabilityAdapter } from '../providers/capability-adapter';
import type { ProviderName } from '../providers/provider';
import { NotificationAdapters } from '../notifications/notification-adapters';
import { QuotaCounter } from '../quotas/quota-counter';
import type { QuotaUsageSource } from '../quotas/quota';
import { QuotaTracker } from '../quotas/quota-tracker';
import { DecisionLog } from './decision-log';
import { Router } from './router';

/**
 * The gateway path: one balanced grant, several Accounts of one Provider.
 * `Router.act` receives the grant's allowed Accounts, so these scenarios prove
 * the load-balancing goal end to end on fakes: the most headroom wins, a 429
 * moves on to the next allowed Account, an ambiguous failure does not, and an
 * Account outside the grant is never tried.
 */
const PROVIDER: ProviderName = 'firecrawl';
const INPUT: ActInput = { query: 'ostia', limit: 3 };

function harness(options: { headroom: Record<string, number>; failing?: Record<string, number> }) {
  const sends: AccountName[] = [];
  const adapter: CapabilityAdapter = {
    provider: PROVIDER,
    capability: 'search',
    isConfigured: () => true,
    inventory: async () => ({ resources: [], headroom: 'unknown' }) as never,
    act: async (_input, account = 'default') => {
      sends.push(account);
      const status = options.failing?.[account];
      if (status) throw new ProviderHttpError(`upstream ${status}`, status);
      return { delivery: 'delivered', detail: { account } } as never;
    },
  };
  const source: QuotaUsageSource = {
    name: 'table',
    fetchUsage: async (provider, _capability, account) =>
      provider !== PROVIDER || options.headroom[account] === undefined
        ? undefined
        : {
            limit: 100,
            used: 100 - options.headroom[account],
            remaining: options.headroom[account],
          },
  };
  const accounts = Object.keys(options.headroom);
  const quotas = new QuotaTracker(
    new QuotaCounter(':memory:'),
    [source],
    10 * 60 * 1000,
    () => Date.now(),
    (provider) => (provider === PROVIDER ? accounts : []),
  );
  const decisions = new DecisionLog(':memory:');
  const router = new Router(
    quotas,
    new NotificationAdapters([]),
    decisions,
    undefined,
    new CapabilityAdapterRegistry([adapter]),
  );
  return { router, sends, decisions };
}

describe('Router.act across the Accounts of one grant', () => {
  test('the Account with the most headroom serves the request', async () => {
    const { router, sends } = harness({ headroom: { a: 20, b: 70 } });
    const result = await router.act('search', INPUT, undefined, undefined, () => true);
    expect(sends).toEqual(['b']);
    expect(result.outcome).toBe('sent');
    expect(result.account).toBe('b');
  });

  test('a 429 on the best Account moves to the next allowed Account', async () => {
    const { router, sends } = harness({ headroom: { a: 20, b: 70 }, failing: { b: 429 } });
    const result = await router.act('search', INPUT, undefined, undefined, () => true);
    expect(sends).toEqual(['b', 'a']);
    expect(result.outcome).toBe('sent');
    expect(result.account).toBe('a');
    expect(result.reason).toBe('fallback');
  });

  test('an ambiguous failure under a grant is not replayed on another Account', async () => {
    const { router, sends } = harness({ headroom: { a: 20, b: 70 }, failing: { b: 503 } });
    const result = await router.act('search', INPUT, undefined, undefined, () => true);
    expect(sends).toEqual(['b']);
    expect(result.outcome).toBe('failed');
  });

  test('an Account outside the grant is never tried, even with the most headroom', async () => {
    const { router, sends } = harness({ headroom: { a: 20, b: 90 }, failing: { a: 429 } });
    const result = await router.act(
      'search',
      INPUT,
      undefined,
      undefined,
      (_p, account) => account === 'a',
    );
    expect(sends).toEqual(['a']);
    expect(result.outcome).toBe('failed');
  });

  test('every attempt is recorded in the decision log', async () => {
    const { router, decisions } = harness({ headroom: { a: 20, b: 70 }, failing: { b: 429 } });
    await router.act('search', INPUT, undefined, undefined, () => true);
    // The log lists the newest decision first.
    expect(decisions.list().map(({ account, outcome }) => [account, outcome])).toEqual([
      ['a', 'sent'],
      ['b', 'failed'],
    ]);
  });
});

/**
 * Two Providers serving one Capability: the same fallback must cross the
 * Provider boundary, not only the Account boundary.
 */
function crossProviderHarness(options: {
  headroom: Partial<Record<ProviderName, number>>;
  failing?: Partial<Record<ProviderName, number>>;
}) {
  const sends: ProviderName[] = [];
  const providers = Object.keys(options.headroom) as ProviderName[];
  const adapters: CapabilityAdapter[] = providers.map((provider) => ({
    provider,
    capability: 'search',
    isConfigured: () => true,
    inventory: async () => ({ resources: [], headroom: 'unknown' }) as never,
    act: async () => {
      sends.push(provider);
      const status = options.failing?.[provider];
      if (status) throw new ProviderHttpError(`upstream ${status}`, status);
      return { delivery: 'delivered', detail: { provider } } as never;
    },
  }));
  const source: QuotaUsageSource = {
    name: 'table',
    fetchUsage: async (provider) => {
      const remaining = options.headroom[provider];
      return remaining === undefined ? undefined : { limit: 100, used: 100 - remaining, remaining };
    },
  };
  const quotas = new QuotaTracker(
    new QuotaCounter(':memory:'),
    [source],
    10 * 60 * 1000,
    () => Date.now(),
    (provider) => (providers.includes(provider) ? ['default'] : []),
  );
  const router = new Router(
    quotas,
    new NotificationAdapters([]),
    new DecisionLog(':memory:'),
    undefined,
    new CapabilityAdapterRegistry(adapters),
  );
  return { router, sends };
}

describe('Router.act across Providers of one Capability', () => {
  test('the Provider with the most headroom serves the request', async () => {
    const { router, sends } = crossProviderHarness({ headroom: { firecrawl: 30, cloudflare: 80 } });
    const result = await router.act('search', INPUT);
    expect(sends).toEqual(['cloudflare']);
    expect(result.provider).toBe('cloudflare');
  });

  test('a 429 moves to the other Provider and the decision says fallback', async () => {
    const { router, sends } = crossProviderHarness({
      headroom: { firecrawl: 30, cloudflare: 80 },
      failing: { cloudflare: 429 },
    });
    const result = await router.act('search', INPUT);
    expect(sends).toEqual(['cloudflare', 'firecrawl']);
    expect(result.outcome).toBe('sent');
    expect(result.provider).toBe('firecrawl');
    expect(result.reason).toBe('fallback');
  });

  test('every Provider exhausted fails instead of guessing', async () => {
    const { router, sends } = crossProviderHarness({
      headroom: { firecrawl: 30, cloudflare: 80 },
      failing: { cloudflare: 429, firecrawl: 429 },
    });
    const result = await router.act('search', INPUT);
    expect(sends).toEqual(['cloudflare', 'firecrawl']);
    expect(result.outcome).toBe('failed');
  });
});
