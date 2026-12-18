import { describe, expect, test } from 'bun:test';
import {
  ABUSE_LIMITS,
  ABUSE_LIMIT_TABLE,
  abuseRule,
  retryAfterSeconds,
  windowStart,
} from './abuse-policy';

describe('abuse policy', () => {
  test('windows are aligned to the epoch so every process agrees', () => {
    const fiveMinutes = 5 * 60;
    expect(windowStart(Date.parse('2026-12-18T08:03:20.000Z'), fiveMinutes)).toBe(
      Date.parse('2026-12-18T08:00:00.000Z'),
    );
    expect(windowStart(Date.parse('2026-12-18T08:05:00.000Z'), fiveMinutes)).toBe(
      Date.parse('2026-12-18T08:05:00.000Z'),
    );
  });

  test('retry after is the rest of the window, at least one second', () => {
    const now = Date.parse('2026-12-18T08:04:30.000Z');
    expect(retryAfterSeconds(now, 5 * 60)).toBe(30);
    expect(retryAfterSeconds(now, 5 * 60) > 0).toBe(true);
  });

  test('every operation has a positive limit and a window', () => {
    for (const [operation, rule] of Object.entries(ABUSE_LIMITS)) {
      expect(abuseRule(operation)).toBe(rule);
      expect(rule.windowSeconds).toBeGreaterThan(0);
      if ('perUser' in rule) expect(rule.perUser).toBeGreaterThan(0);
      if ('perWorkspace' in rule) expect(rule.perWorkspace).toBeGreaterThan(0);
    }
    expect(abuseRule('not.an.operation')).toBeUndefined();
  });

  test('the table exposes the same rules without losing one-sided limits', () => {
    expect(ABUSE_LIMIT_TABLE.map((row) => row.operation)).toEqual(
      Object.keys(ABUSE_LIMITS) as never[],
    );
    const provision = ABUSE_LIMIT_TABLE.find((row) => row.operation === 'beta.provision');
    expect(provision?.perUser).toBeGreaterThan(0);
    expect(provision?.perWorkspace).toBeNull();
  });
});
