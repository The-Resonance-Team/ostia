import { describe, expect, test } from 'bun:test';
import type { ResendUsageReport } from '@ostia/contracts';
import { ResendApiError } from '../connection/errors';
import { RESEND_CONSERVATIVE_POOL, resendEligibility, resendFallback } from './eligibility';

function report(overrides: Partial<ResendUsageReport> = {}): ResendUsageReport {
  return {
    account: 'default',
    measured: true,
    metrics: [
      {
        metric: 'email-daily',
        limit: 100,
        used: 98,
        remaining: 2,
        headroomPercent: 2,
        windowEndsAt: '2026-12-16T00:00:00.000Z',
      },
    ],
    headroomPercent: 2,
    collectedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('Resend eligibility and fallback', () => {
  test('only a measured, positive allowance is ready', () => {
    expect(resendEligibility(undefined)).toEqual({
      operation: 'notify',
      eligible: false,
      reason: 'no-credentials',
    });
    expect(resendEligibility(report({ measured: false, headroomPercent: null }))).toEqual({
      operation: 'notify',
      eligible: false,
      reason: 'no-verified-allowance',
    });
    expect(resendEligibility(report({ headroomPercent: 0 }))).toEqual({
      operation: 'notify',
      eligible: false,
      reason: 'allowance-exhausted',
    });
    expect(resendEligibility(report())).toEqual({
      operation: 'notify',
      eligible: true,
      reason: 'ready',
    });
  });

  test('a 429 never falls back onto the conservative shared pool', () => {
    const first = { account: 'default', pool: RESEND_CONSERVATIVE_POOL, headroomPercent: 2 };
    const second = { account: 'alias', pool: RESEND_CONSERVATIVE_POOL, headroomPercent: 1 };
    expect(
      resendFallback([first, second], new ResendApiError('rate-limited', 'limited'), [first]),
    ).toMatchObject({ candidates: [], replay: 'blocked', markPoolExhausted: true });
  });

  test('a proven separate pool is a legal fallback and an ambiguous failure is not', () => {
    const separate = { account: 'other', pool: 'resend:team:b', headroomPercent: 20 };
    expect(
      resendFallback([separate], new ResendApiError('rate-limited', 'limited'), [
        { account: 'default', pool: RESEND_CONSERVATIVE_POOL, headroomPercent: 2 },
      ]).replay,
    ).toBe('allowed');
    expect(resendFallback([separate], new ResendApiError('timeout', 'timed out')).replay).toBe(
      'blocked',
    );
  });
});
