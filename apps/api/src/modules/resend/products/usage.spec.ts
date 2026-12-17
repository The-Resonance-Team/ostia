import { describe, expect, test } from 'bun:test';
import { RESEND_FREE_LIMITS, resendEvidence, resendHeadroom, resendUsageReport } from './usage';

const cutoff = Date.parse('2026-12-15T04:00:00.000Z');
const usage = {
  emails: {
    daily: { used: 98, limit: 100, resets_at: '2026-12-16T00:00:00.000Z' },
    monthly: { used: 2_980, limit: 3_000, resets_at: '2027-01-01T00:00:00.000Z' },
  },
};

describe('Resend measured windows', () => {
  test('both windows at their reviewed limits are one measurement', () => {
    expect(resendEvidence(usage, cutoff)?.metrics).toMatchObject([
      { metric: 'email-daily', limit: RESEND_FREE_LIMITS.daily, used: 98, remaining: 2 },
      { metric: 'email-monthly', limit: RESEND_FREE_LIMITS.monthly, used: 2_980, remaining: 20 },
    ]);
    expect(resendHeadroom(resendEvidence(usage, cutoff))).toBe(0.7);
  });

  test('one unverified window makes the whole answer unmeasured', () => {
    expect(
      resendEvidence(
        {
          emails: {
            ...usage.emails,
            daily: { used: 1, limit: 500, resets_at: '2026-12-16T00:00:00.000Z' },
          },
        },
        cutoff,
      ),
    ).toBeUndefined();
    expect(
      resendEvidence(
        {
          emails: {
            ...usage.emails,
            monthly: { used: 1, limit: 3_000, resets_at: '2026-12-14T00:00:00.000Z' },
          },
        },
        cutoff,
      ),
    ).toBeUndefined();
    expect(resendEvidence({ emails: { daily: usage.emails.daily } }, cutoff)).toBeUndefined();
    expect(resendEvidence(undefined, cutoff)).toBeUndefined();
  });

  test('an unmeasured report keeps no metric and explains why', () => {
    const report = resendUsageReport('default', { emails: {} }, cutoff);
    expect(report).toMatchObject({
      account: 'default',
      measured: false,
      metrics: [],
      headroomPercent: null,
    });
    expect(report.reason).toBeString();
    expect(resendUsageReport('default', usage, cutoff)).toMatchObject({
      measured: true,
      headroomPercent: 0.7,
    });
  });
});
