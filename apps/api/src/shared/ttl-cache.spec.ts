import { describe, expect, test } from 'bun:test';
import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  test('serves a value until its TTL expires', () => {
    let now = 1_000;
    const cache = new TtlCache<number>(100, () => now);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    now += 99;
    expect(cache.get('a')).toBe(1);
    now += 1;
    expect(cache.get('a')).toBeUndefined();
  });

  test('coalesces concurrent loads of one key into a single call', async () => {
    const cache = new TtlCache<string>(1_000);
    let calls = 0;
    const loader = async () => {
      calls += 1;
      await Promise.resolve();
      return 'value';
    };
    const [first, second] = await Promise.all([
      cache.load('key', loader),
      cache.load('key', loader),
    ]);
    expect(first).toBe('value');
    expect(second).toBe('value');
    expect(calls).toBe(1);
    // A later load reads the cached value instead of calling again.
    expect(await cache.load('key', loader)).toBe('value');
    expect(calls).toBe(1);
  });

  test('does not cache a rejected load', async () => {
    const cache = new TtlCache<string>(1_000);
    await expect(cache.load('key', () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    expect(cache.get('key')).toBeUndefined();
    expect(await cache.load('key', () => Promise.resolve('second'))).toBe('second');
  });

  test('stays bounded, dropping expired entries before the oldest', () => {
    let now = 0;
    const cache = new TtlCache<number>(10, () => now, 3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    now = 100; // everything expired
    cache.set('d', 4);
    expect(cache.size).toBe(1);
    expect(cache.get('d')).toBe(4);

    now = 200;
    const fresh = new TtlCache<number>(1_000, () => now, 2);
    fresh.set('a', 1);
    fresh.set('b', 2);
    fresh.set('c', 3);
    expect(fresh.get('a')).toBeUndefined();
    expect(fresh.get('b')).toBe(2);
    expect(fresh.get('c')).toBe(3);
  });
});
