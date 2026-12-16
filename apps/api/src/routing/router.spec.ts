import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { NotificationAdapters } from '../notifications/notification-adapters';
import type { NotificationAdapter } from '../notifications/notification';
import { QuotaTracker } from '../quotas/quota-tracker';
import { QuotaCounter } from '../quotas/quota-counter';
import type { QuotaUsageSource } from '../quotas/quota';
import type { ProviderName } from '../providers/provider';
import { ProviderHttpError } from '../capabilities/http';
import { DecisionLog } from './decision-log';
import { Router } from './router';
import { RoutingPin } from './routing-pin';

/** One Provider's fixed headroom for the table. */
type Headroom = { limit: number; used: number } | 'unknown';

type Case = {
  name: string;
  /** Headroom per Provider; an absent Provider has no configured limit. */
  quotas: Partial<Record<ProviderName, Headroom>>;
  /** Providers with a configured notification adapter. */
  configured?: ProviderName[];
  /** Adapters that throw when they send. */
  failing?: Partial<Record<ProviderName, string>>;
  /** Adapters that throw an HTTP error with this status when they send. */
  failingStatus?: Partial<Record<ProviderName, number>>;
  pin?: ProviderName;
  /** Adapter names, in send order, expected from every attempt. */
  expectedSends: ProviderName[];
  /** Providers a quota failure must have marked exhausted (headroom 0, limit 0). */
  exhausted?: ProviderName[];
  /** The final decision. */
  expected: {
    provider: ProviderName | null;
    reason: 'pinned' | 'highest-headroom' | 'fallback';
    outcome: 'sent' | 'failed';
  };
};

const CASES: Case[] = [
  {
    name: 'a pinned request bypasses routing even with lower headroom',
    quotas: { cloudflare: { limit: 100, used: 90 }, 'oracle-cloud': { limit: 100, used: 1 } },
    pin: 'cloudflare',
    expectedSends: ['cloudflare'],
    expected: { provider: 'cloudflare', reason: 'pinned', outcome: 'sent' },
  },
  {
    name: 'a pinned request to an unconfigured Provider fails without sending',
    quotas: { cloudflare: { limit: 100, used: 0 } },
    configured: ['oracle-cloud'],
    pin: 'cloudflare',
    expectedSends: [],
    expected: { provider: 'cloudflare', reason: 'pinned', outcome: 'failed' },
  },
  {
    name: 'the highest headroom wins',
    quotas: { cloudflare: { limit: 100, used: 80 }, 'oracle-cloud': { limit: 100, used: 10 } },
    expectedSends: ['oracle-cloud'],
    expected: { provider: 'oracle-cloud', reason: 'highest-headroom', outcome: 'sent' },
  },
  {
    name: 'a tie goes round-robin: the first request picks the first Provider',
    quotas: { cloudflare: { limit: 10, used: 5 }, 'oracle-cloud': { limit: 10, used: 5 } },
    expectedSends: ['cloudflare'],
    expected: { provider: 'cloudflare', reason: 'highest-headroom', outcome: 'sent' },
  },
  {
    name: 'unknown quota counts as exhausted and is skipped',
    quotas: { cloudflare: 'unknown', 'oracle-cloud': { limit: 100, used: 20 } },
    expectedSends: ['oracle-cloud'],
    expected: { provider: 'oracle-cloud', reason: 'highest-headroom', outcome: 'sent' },
  },
  {
    name: 'all exhausted fails instead of guessing',
    quotas: { cloudflare: { limit: 10, used: 10 }, 'oracle-cloud': { limit: 10, used: 10 } },
    expectedSends: [],
    expected: { provider: null, reason: 'highest-headroom', outcome: 'failed' },
  },
  {
    name: 'a quota failure falls back to the next Provider',
    quotas: { cloudflare: { limit: 100, used: 0 }, 'oracle-cloud': { limit: 100, used: 50 } },
    failing: { cloudflare: 'quota exceeded' },
    expectedSends: ['cloudflare', 'oracle-cloud'],
    exhausted: ['cloudflare'],
    expected: { provider: 'oracle-cloud', reason: 'fallback', outcome: 'sent' },
  },
  {
    name: 'a 429 HTTP error falls back even when the message says nothing about quota',
    quotas: { cloudflare: { limit: 100, used: 0 }, 'oracle-cloud': { limit: 100, used: 50 } },
    failingStatus: { cloudflare: 429 },
    expectedSends: ['cloudflare', 'oracle-cloud'],
    exhausted: ['cloudflare'],
    expected: { provider: 'oracle-cloud', reason: 'fallback', outcome: 'sent' },
  },
  {
    name: 'a 402 payment-required error counts as quota and falls back',
    quotas: { cloudflare: { limit: 100, used: 0 }, 'oracle-cloud': { limit: 100, used: 50 } },
    failingStatus: { cloudflare: 402 },
    expectedSends: ['cloudflare', 'oracle-cloud'],
    exhausted: ['cloudflare'],
    expected: { provider: 'oracle-cloud', reason: 'fallback', outcome: 'sent' },
  },
  {
    name: 'a non-quota failure is recorded and not retried elsewhere',
    quotas: { cloudflare: { limit: 100, used: 0 }, 'oracle-cloud': { limit: 100, used: 50 } },
    failing: { cloudflare: 'bad request: invalid payload' },
    expectedSends: ['cloudflare'],
    expected: { provider: 'cloudflare', reason: 'highest-headroom', outcome: 'failed' },
  },
];

describe('Router', () => {
  test.each(CASES)('$name', async (testCase) => {
    const sends: ProviderName[] = [];
    const adapters = new NotificationAdapters(
      (testCase.configured ?? ['cloudflare', 'oracle-cloud']).map((provider) =>
        fakeAdapter(
          provider,
          sends,
          testCase.failing?.[provider],
          testCase.failingStatus?.[provider],
        ),
      ),
    );
    const counter = new QuotaCounter(':memory:');
    const source: QuotaUsageSource = {
      name: 'table',
      fetchUsage: async (provider) => {
        const entry = testCase.quotas[provider];
        if (entry === undefined || entry === 'unknown') return undefined;
        return { limit: entry.limit, used: entry.used, remaining: entry.limit - entry.used };
      },
    };
    const quotas = new QuotaTracker(counter, [source], 10 * 60 * 1000, () => Date.now());
    const decisions = new DecisionLog(':memory:');
    const router = new Router(quotas, adapters, decisions);

    const result = await router.notify({ message: 'hello' }, testCase.pin);

    expect(sends).toEqual(testCase.expectedSends);
    expect({
      provider: result.provider,
      reason: result.reason,
      outcome: result.outcome,
    }).toEqual(testCase.expected);
    // Every attempt is logged, newest last.
    expect(decisions.list()).toHaveLength(testCase.expectedSends.length || 1);
    // A quota failure marks the Provider exhausted: no headroom, no allowance.
    for (const provider of testCase.exhausted ?? []) {
      const snapshot = await quotas.snapshot(provider, 'notifications');
      expect(snapshot.headroomPercent).toBe(0);
      expect(snapshot.usage?.limit).toBe(0);
    }
    decisions.close();
  });

  test('the Account with the highest headroom wins within a Provider', async () => {
    const seen: string[] = [];
    const adapters = new NotificationAdapters([accountAdapter('cloudflare', seen)]);
    const source: QuotaUsageSource = {
      name: 'per-account',
      fetchUsage: async (_provider, _capability, account) =>
        account === 'work'
          ? { limit: 10, used: 0, remaining: 10 }
          : { limit: 10, used: 8, remaining: 2 },
    };
    const quotas = new QuotaTracker(
      new QuotaCounter(':memory:'),
      [source],
      10 * 60 * 1000,
      () => Date.now(),
      () => ['default', 'work'],
    );
    const decisions = new DecisionLog(':memory:');
    const router = new Router(quotas, adapters, decisions);

    const result = await router.notify({ message: 'hello' });

    expect(result.account).toBe('work');
    expect(seen).toEqual(['cloudflare:work']);
    expect(decisions.list()[0]).toMatchObject({ provider: 'cloudflare', account: 'work' });
    decisions.close();
  });

  test('a pinned Provider still picks the Account with the most headroom', async () => {
    const seen: string[] = [];
    const adapters = new NotificationAdapters([accountAdapter('cloudflare', seen)]);
    const source: QuotaUsageSource = {
      name: 'per-account',
      fetchUsage: async (_provider, _capability, account) =>
        account === 'work'
          ? { limit: 10, used: 0, remaining: 10 }
          : { limit: 10, used: 10, remaining: 0 },
    };
    const quotas = new QuotaTracker(
      new QuotaCounter(':memory:'),
      [source],
      10 * 60 * 1000,
      () => Date.now(),
      () => ['default', 'work'],
    );
    const router = new Router(quotas, adapters, new DecisionLog(':memory:'));

    const result = await router.notify({ message: 'hello' }, 'cloudflare');

    expect(result.account).toBe('work');
    expect(seen).toEqual(['cloudflare:work']);
  });

  test.each([
    {
      status: 429,
      account: undefined,
      outcome: 'sent',
      attempts: ['cloudflare:default', 'cloudflare:work'],
    },
    { status: 503, account: undefined, outcome: 'failed', attempts: ['cloudflare:default'] },
    { status: 429, account: 'default', outcome: 'failed', attempts: ['cloudflare:default'] },
  ])(
    'provider pin retries only an unambiguous quota rejection without an account pin (%o)',
    async ({ status, account, outcome, attempts }) => {
      const seen: string[] = [];
      const preferred: NotificationAdapter = {
        ...accountAdapter('cloudflare', seen),
        send: async (_message, label) => {
          seen.push(`cloudflare:${label}`);
          if (label === 'default')
            throw Object.assign(new Error('Provider quota response'), { status });
          return { delivery: 'fixture delivery' };
        },
      };
      const adapters = new NotificationAdapters([preferred, accountAdapter('oracle-cloud', seen)]);
      const source: QuotaUsageSource = {
        name: 'fixture',
        fetchUsage: async (_provider, _capability, label) => ({
          limit: 10,
          used: label === 'default' ? 1 : 2,
          remaining: label === 'default' ? 9 : 8,
        }),
      };
      const quotas = new QuotaTracker(
        new QuotaCounter(':memory:'),
        [source],
        60_000,
        Date.now,
        () => ['default', 'work'],
      );
      const decisions = new DecisionLog(':memory:');
      try {
        const result = await new Router(quotas, adapters, decisions).notify(
          { message: 'fixture' },
          'cloudflare',
          account,
        );
        expect(result.outcome).toBe(outcome);
        expect(seen).toEqual([...attempts]);
      } finally {
        decisions.close();
      }
    },
  );

  test('a pinned Provider with unknown quota is blocked in preview and execution', async () => {
    const seen: string[] = [];
    const adapters = new NotificationAdapters([accountAdapter('cloudflare', seen)]);
    const source: QuotaUsageSource = { name: 'none', fetchUsage: async () => undefined };
    const quotas = new QuotaTracker(new QuotaCounter(':memory:'), [source]);
    const router = new Router(quotas, adapters, new DecisionLog(':memory:'));

    const preview = await router.preview({
      operation: 'notify',
      capability: 'notifications',
      provider: 'cloudflare',
    });
    const result = await router.notify({ message: 'hello' }, 'cloudflare');

    expect(preview.candidates[0]?.status).toBe('unknown-quota');
    expect(result.outcome).toBe('failed');
    expect(seen).toEqual([]);
  });

  test('an explicit Account restricts the candidates to that Account', async () => {
    const seen: string[] = [];
    const adapters = new NotificationAdapters([accountAdapter('cloudflare', seen)]);
    const source: QuotaUsageSource = {
      name: 'per-account',
      fetchUsage: async (_provider, _capability, account) =>
        account === 'work'
          ? { limit: 10, used: 0, remaining: 10 }
          : { limit: 10, used: 8, remaining: 2 },
    };
    const quotas = new QuotaTracker(
      new QuotaCounter(':memory:'),
      [source],
      10 * 60 * 1000,
      () => Date.now(),
      () => ['default', 'work'],
    );
    const router = new Router(quotas, adapters, new DecisionLog(':memory:'));

    const result = await router.notify({ message: 'hello' }, undefined, 'default');

    expect(result.account).toBe('default');
    expect(seen).toEqual(['cloudflare:default']);
  });

  test('a tie alternates between the tied Providers', async () => {
    const sends: ProviderName[] = [];
    const adapters = new NotificationAdapters([
      fakeAdapter('cloudflare', sends),
      fakeAdapter('oracle-cloud', sends),
    ]);
    const source: QuotaUsageSource = {
      name: 'table',
      fetchUsage: async () => ({ limit: 10, used: 5, remaining: 5 }),
    };
    const router = new Router(
      new QuotaTracker(new QuotaCounter(':memory:'), [source]),
      adapters,
      new DecisionLog(':memory:'),
    );

    const first = await router.notify({ message: 'one' });
    const second = await router.notify({ message: 'two' });
    const third = await router.notify({ message: 'three' });

    expect([first.provider, second.provider, third.provider]).toEqual([
      'cloudflare',
      'oracle-cloud',
      'cloudflare',
    ]);
  });

  test('a routed request increments the local counter for the chosen Provider', async () => {
    const adapters = new NotificationAdapters([fakeAdapter('cloudflare', [])]);
    const counter = new QuotaCounter(':memory:');
    const source: QuotaUsageSource = {
      name: 'table',
      fetchUsage: async () => ({ limit: 10, used: 0, remaining: 10 }),
    };
    const router = new Router(
      new QuotaTracker(counter, [source]),
      adapters,
      new DecisionLog(':memory:'),
    );

    await router.notify({ message: 'hello' });

    expect(counter.used('cloudflare', 'notifications')).toBe(1);
    expect(counter.used('oracle-cloud', 'notifications')).toBe(0);
  });

  test('readiness reports one reason per supported candidate', async () => {
    const adapters = new NotificationAdapters([
      fakeAdapter('cloudflare', []),
      fakeAdapter('oracle-cloud', []),
      { ...fakeAdapter('resend', []), isConfigured: () => false },
    ]);
    const source: QuotaUsageSource = {
      name: 'readiness',
      fetchUsage: async (provider) =>
        provider === 'cloudflare'
          ? { limit: 10, used: 4, remaining: 6 }
          : provider === 'oracle-cloud'
            ? { limit: 10, used: 10, remaining: 0 }
            : undefined,
    };
    const quotas = new QuotaTracker(new QuotaCounter(':memory:'), [source], 10 * 60 * 1000, () =>
      Date.now(),
    );
    const router = new Router(quotas, adapters, new DecisionLog(':memory:'));

    const [row] = await router.readiness();
    const reasons = Object.fromEntries(row!.candidates.map((item) => [item.provider, item.reason]));

    expect(reasons.cloudflare).toBe('ready');
    expect(reasons['oracle-cloud']).toBe('allowance-exhausted');
    expect(reasons.resend).toBe('no-credentials');
    // Providers without a notification adapter are not candidates.
    expect(reasons.vercel).toBeUndefined();
    expect(row!.candidates).toHaveLength(3);
  });

  test('readiness marks candidates outside the global pin', async () => {
    const adapters = new NotificationAdapters([
      fakeAdapter('cloudflare', []),
      fakeAdapter('oracle-cloud', []),
    ]);
    const source: QuotaUsageSource = {
      name: 'pin',
      fetchUsage: async () => ({ limit: 10, used: 1, remaining: 9 }),
    };
    const pinPath = join(tmpdir(), `routing-pin-${randomUUID()}.json`);
    const pin = new RoutingPin(pinPath);
    pin.set('cloudflare');
    const router = new Router(
      new QuotaTracker(new QuotaCounter(':memory:'), [source]),
      adapters,
      new DecisionLog(':memory:'),
      pin,
    );

    const [row] = await router.readiness();
    const reasons = Object.fromEntries(row!.candidates.map((item) => [item.provider, item.reason]));

    expect(row!.ready).toBe(true);
    expect(reasons.cloudflare).toBe('ready');
    expect(reasons['oracle-cloud']).toBe('outside-pin');
    rmSync(pinPath, { force: true });
  });

  test('readiness reports the free allowance guard when every account is exhausted', async () => {
    const adapters = new NotificationAdapters([fakeAdapter('cloudflare', [])]);
    const source: QuotaUsageSource = {
      name: 'zero',
      fetchUsage: async () => ({ limit: 10, used: 10, remaining: 0 }),
    };
    const router = new Router(
      new QuotaTracker(new QuotaCounter(':memory:'), [source]),
      adapters,
      new DecisionLog(':memory:'),
    );

    const [row] = await router.readiness();

    expect(row!.blockedByAllowance).toBe(true);
    expect(row!.ready).toBe(false);
    expect(row!.candidates.map((item) => item.reason)).toEqual(['free-allowance-guard']);
  });

  test('the injected clock is what the tracker reads', async () => {
    let now = 1_000;
    const source: QuotaUsageSource = {
      name: 'table',
      fetchUsage: async () => ({ limit: 10, used: 0, remaining: 10 }),
    };
    const tracker = new QuotaTracker(new QuotaCounter(':memory:'), [source], 5_000, () => now);
    const first = await tracker.snapshot('cloudflare', 'notifications');
    now += 6_000;
    const second = await tracker.snapshot('cloudflare', 'notifications');
    expect(first.headroomPercent).toBe(100);
    expect(second.headroomPercent).toBe(100);

    tracker.markExhausted('cloudflare', 'notifications');
    expect((await tracker.snapshot('cloudflare', 'notifications')).headroomPercent).toBe(0);
    now += 20 * 60 * 1000;
    expect((await tracker.snapshot('cloudflare', 'notifications')).headroomPercent).toBe(100);
  });
});

function accountAdapter(provider: ProviderName, seen: string[]): NotificationAdapter {
  return {
    provider,
    capability: 'notifications',
    isConfigured: () => true,
    send: async (_notification, account) => {
      seen.push(`${provider}:${account ?? 'default'}`);
      return { delivery: `${provider}-delivery` };
    },
  };
}

function fakeAdapter(
  provider: ProviderName,
  sends: ProviderName[],
  failure?: string,
  failureStatus?: number,
): NotificationAdapter {
  return {
    provider,
    capability: 'notifications',
    isConfigured: () => true,
    send: async () => {
      sends.push(provider);
      if (failureStatus !== undefined) {
        throw new ProviderHttpError(
          `${provider} send failed with ${failureStatus}: upstream rejected it`,
          failureStatus,
        );
      }
      if (failure) throw new Error(failure);
      return { delivery: `${provider}-delivery` };
    },
  };
}
