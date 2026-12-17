import { describe, expect, test } from 'bun:test';
import { QuotaCounter, quotaKey, usedQuota, DEFAULT_QUOTA_WINDOW_MS } from './quota-counter';

const day = 24 * 60 * 60 * 1000;

describe('QuotaCounter', () => {
  test('counts one routed request per key and reads it back', () => {
    const counter = new QuotaCounter(':memory:');
    expect(counter.used('resend', 'notifications')).toBe(0);
    expect(counter.increment('resend', 'notifications')).toBe(1);
    expect(counter.increment('resend', 'notifications')).toBe(2);
    expect(counter.used('resend', 'notifications')).toBe(2);
    expect(counter.used('resend', 'notifications', 'work')).toBe(0);
  });

  test('a legacy pre-account row still counts for the default account', () => {
    expect(
      usedQuota(
        { 'resend:notifications': 4 },
        { provider: 'resend', capability: 'notifications', account: 'default' },
      ),
    ).toBe(4);
  });

  test('the window rolls after the configured span', () => {
    let now = new Date('2026-12-01T00:00:00.000Z');
    const counter = new QuotaCounter(':memory:', () => now, 7 * day);
    counter.increment('neon', 'database');
    now = new Date('2026-12-07T23:59:59.000Z');
    expect(counter.used('neon', 'database')).toBe(1);
    now = new Date('2026-12-08T00:00:00.000Z');
    expect(counter.used('neon', 'database')).toBe(0);
  });

  test('the default window matches the free-tier month', () => {
    expect(DEFAULT_QUOTA_WINDOW_MS).toBe(30 * day);
  });

  test('the key names provider, account and capability', () => {
    expect(quotaKey('upstash', 'cache', 'work')).toBe('upstash:work:cache');
  });
});
