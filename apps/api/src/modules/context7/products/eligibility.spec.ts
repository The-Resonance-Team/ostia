import { describe, expect, test } from 'bun:test';
import type { Context7UsageReport } from '@ostia/contracts';
import { Context7ApiError } from '../connection/errors';
import { context7Eligibility, context7Fallback } from './eligibility';

function report(overrides: Partial<Context7UsageReport> = {}): Context7UsageReport {
  return {
    account: 'default',
    measured: true,
    plan: 'free',
    limit: 1_000,
    used: 412,
    headroomPercent: 58.8,
    windowEndsAt: '2027-01-01T00:00:00.000Z',
    ledger: 'context7:teamspace:team-personal',
    collectedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('Context7 eligibility and fallback', () => {
  test('an unverified teamspace or unmeasured allowance is never ready', () => {
    expect(context7Eligibility(undefined)).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'no-credentials',
    });
    expect(context7Eligibility(report({ ledger: null }))).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'no-verified-allowance',
    });
    expect(context7Eligibility(report({ measured: false, headroomPercent: null }))).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'no-verified-allowance',
    });
    expect(context7Eligibility(report({ headroomPercent: 0 }))).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'allowance-exhausted',
    });
    expect(context7Eligibility(report())).toEqual({
      operation: 'act',
      eligible: true,
      reason: 'ready',
    });
  });

  test('a 429 never falls back onto another credential in the same ledger', () => {
    const first = { account: 'default', ledger: 'context7:teamspace:t', headroomPercent: 58 };
    const second = { account: 'alias', ledger: 'context7:teamspace:t', headroomPercent: 50 };
    expect(
      context7Fallback([first, second], new Context7ApiError('rate-limited', 'limited'), [first]),
    ).toMatchObject({ candidates: [], replay: 'blocked', markLedgerExhausted: true });
    expect(
      context7Fallback(
        [first, { ...second, ledger: 'context7:teamspace:u' }],
        new Context7ApiError('rate-limited', 'limited'),
        [first],
      ).candidates.map(({ account }) => account),
    ).toEqual(['alias']);
  });

  test('an ambiguous failure never replays', () => {
    const next = { account: 'alias', ledger: 'context7:teamspace:u', headroomPercent: 50 };
    const plan = context7Fallback([next], new Context7ApiError('timeout', 'timed out'));
    expect(plan.candidates).toEqual([]);
    expect(plan.replay).toBe('blocked');
  });
});
