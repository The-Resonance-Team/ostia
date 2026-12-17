import { describe, expect, test } from 'bun:test';
import {
  ConfigQuotaSource,
  environmentQuotaLimits,
  parseQuotaLimits,
  quotaLimit,
} from './quota-config';

describe('quota configuration', () => {
  test('a bare number and a limit object are the same limit', () => {
    const limits = parseQuotaLimits(
      '{"resend":{"notifications":100},"neon":{"database":{"limit":5}}}',
    );
    expect(quotaLimit(limits, 'resend', 'notifications')).toBe(100);
    expect(quotaLimit(limits, 'neon', 'database')).toBe(5);
    expect(quotaLimit(limits, 'neon', 'storage')).toBeUndefined();
  });

  test('an empty value is no limits; a non-object is refused', () => {
    expect(parseQuotaLimits(undefined)).toEqual({});
    expect(parseQuotaLimits('  ')).toEqual({});
    expect(() => parseQuotaLimits('[1]')).toThrow('JSON object');
  });

  test('the Ostia name wins over the ported one', () => {
    expect(
      environmentQuotaLimits({
        OSTIA_QUOTAS: '{"neon":{"database":2}}',
        CONTROL_QUOTAS: '{"neon":{"database":9}}',
      }),
    ).toEqual({ neon: { database: 2 } });
    expect(environmentQuotaLimits({ CONTROL_QUOTAS: '{"neon":{"database":9}}' })).toEqual({
      neon: { database: 9 },
    });
  });

  test('a configured limit is a real number; absent or zero is unknown', async () => {
    const source = new ConfigQuotaSource(
      parseQuotaLimits('{"neon":{"database":7},"turso":{"database":0}}'),
    );
    expect(await source.fetchUsage('neon', 'database')).toEqual({
      limit: 7,
      used: 0,
      remaining: 7,
    });
    expect(await source.fetchUsage('turso', 'database')).toBeUndefined();
    expect(await source.fetchUsage('supabase', 'database')).toBeUndefined();
  });
});
