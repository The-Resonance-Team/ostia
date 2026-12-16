import { describe, expect, test } from 'bun:test';
import type { QuotaUsageSource } from './quota';
import { QuotaCounter } from './quota-counter';
import { QuotaTracker } from './quota-tracker';

function tracker(limits: { limit: number; used: number } | undefined): QuotaTracker {
  const source: QuotaUsageSource = {
    name: 'table',
    fetchUsage: async () =>
      limits === undefined
        ? undefined
        : { limit: limits.limit, used: limits.used, remaining: limits.limit - limits.used },
  };
  return new QuotaTracker(new QuotaCounter(':memory:'), [source]);
}

describe('QuotaTracker', () => {
  test('each Account counts and exhausts on its own', async () => {
    const source: QuotaUsageSource = {
      name: 'per-account',
      fetchUsage: async (_provider, _capability, account) =>
        account === 'work'
          ? { limit: 10, used: 0, remaining: 10 }
          : { limit: 100, used: 0, remaining: 100 },
    };
    const tracker = new QuotaTracker(
      new QuotaCounter(':memory:'),
      [source],
      undefined,
      undefined,
      () => ['default', 'work'],
    );

    tracker.recordUse('cloudflare', 'notifications', 'work');
    tracker.recordUse('cloudflare', 'notifications', 'work');

    expect((await tracker.snapshot('cloudflare', 'notifications', 'work')).usage?.used).toBe(2);
    expect((await tracker.snapshot('cloudflare', 'notifications', 'default')).usage?.used).toBe(0);

    tracker.markExhausted('cloudflare', 'notifications', 'work');
    expect((await tracker.snapshot('cloudflare', 'notifications', 'work')).headroomPercent).toBe(0);
    expect((await tracker.snapshot('cloudflare', 'notifications', 'default')).headroomPercent).toBe(
      100,
    );

    const all = await tracker.snapshots('notifications');
    expect(all.filter((s) => s.provider === 'cloudflare').map((s) => s.account)).toEqual([
      'default',
      'work',
    ]);
  });

  test('a zero limit is exhausted (0), not NaN', async () => {
    const snapshot = await tracker({ limit: 0, used: 0 }).snapshot('cloudflare', 'notifications');

    expect(snapshot.headroomPercent).toBe(0);
    expect(snapshot.usage).toEqual({ limit: 0, used: 0, remaining: 0 });
  });

  test('a negative limit is exhausted (0), not a negative percentage', async () => {
    const snapshot = await tracker({ limit: -5, used: 0 }).snapshot('cloudflare', 'notifications');

    expect(snapshot.headroomPercent).toBe(0);
  });

  test('a positive limit reports the remaining fraction', async () => {
    const snapshot = await tracker({ limit: 100, used: 25 }).snapshot(
      'cloudflare',
      'notifications',
    );

    expect(snapshot.headroomPercent).toBe(75);
  });

  test('no source answer is unknown (null), which the router treats as exhausted', async () => {
    const snapshot = await tracker(undefined).snapshot('cloudflare', 'notifications');

    expect(snapshot.headroomPercent).toBeNull();
    expect(snapshot.usage).toBeNull();
  });
});
