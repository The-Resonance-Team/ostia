import { describe, expect, test } from 'bun:test';
import { formatScope, isAccountLabel, parseScope } from './scope';

describe('scope identity', () => {
  test('a Provider scope round-trips', () => {
    const identity = {
      provider: 'resend' as const,
      capability: 'notifications' as const,
      account: 'work',
    };
    expect(parseScope(formatScope(identity))).toEqual(identity);
  });

  test('an unnamed account is the default account', () => {
    expect(parseScope('neon:database')).toEqual({
      provider: 'neon',
      capability: 'database',
      account: 'default',
    });
  });

  test('a non-Provider scope is not guessed into a Provider row', () => {
    expect(parseScope('firecrawl:team:abc123')).toBeUndefined();
    expect(parseScope('unknown:database:default')).toBeUndefined();
    expect(parseScope('neon:unknown:default')).toBeUndefined();
    expect(parseScope('neon:database:default:extra')).toBeUndefined();
  });

  test('an account label is a bounded display name, never the metadata key', () => {
    expect(isAccountLabel('work')).toBe(true);
    expect(isAccountLabel('work.eu-1')).toBe(true);
    expect(isAccountLabel('__meta')).toBe(false);
    expect(isAccountLabel('')).toBe(false);
    expect(isAccountLabel('a'.repeat(65))).toBe(false);
  });
});
