import { describe, expect, test } from 'bun:test';
import {
  FIRECRAWL_FREE_PLAN_CREDITS,
  firecrawlAllowance,
  firecrawlCreditReport,
  firecrawlEvidence,
  firecrawlHeadroom,
} from './credit-usage';

const cutoff = Date.parse('2026-12-15T04:00:00.000Z');
const usage = {
  remainingCredits: 250,
  planCredits: 1_000,
  billingPeriodStart: '2026-12-01T00:00:00.000Z',
  billingPeriodEnd: '2027-01-01T00:00:00.000Z',
};

describe('Firecrawl credit usage', () => {
  test('measures used credits for the live free plan window', () => {
    expect(firecrawlAllowance(usage)).toMatchObject({ limit: 1_000, used: 750 });
    expect(firecrawlEvidence(usage, cutoff)).toMatchObject({
      cutoff,
      metric: 'credits',
      limit: FIRECRAWL_FREE_PLAN_CREDITS,
      used: 750,
      window: {
        kind: 'month',
        startsAt: '2026-12-01T00:00:00.000Z',
        endsAt: '2027-01-01T00:00:00.000Z',
      },
    });
    expect(firecrawlHeadroom(firecrawlEvidence(usage, cutoff))).toBe(25);
  });

  test('rejects a plan that is not the free 1,000 credits', () => {
    expect(firecrawlEvidence({ ...usage, planCredits: 500_000 }, cutoff)).toBeUndefined();
    expect(firecrawlEvidence({ ...usage, planCredits: undefined }, cutoff)).toBeUndefined();
  });

  test('rejects a balance outside the plan', () => {
    expect(firecrawlAllowance({ ...usage, remainingCredits: -1 })).toBeUndefined();
    expect(firecrawlAllowance({ ...usage, remainingCredits: 1_001 })).toBeUndefined();
  });

  test('rejects a billing period that is not live or is longer than a month', () => {
    expect(
      firecrawlEvidence({ ...usage, billingPeriodEnd: '2026-12-14T00:00:00.000Z' }, cutoff),
    ).toBeUndefined();
    expect(firecrawlEvidence({ ...usage, billingPeriodStart: null }, cutoff)).toBeUndefined();
    expect(
      firecrawlEvidence(
        {
          ...usage,
          billingPeriodStart: '2026-01-01T00:00:00.000Z',
          billingPeriodEnd: '2027-01-01T00:00:00.000Z',
        },
        cutoff,
      ),
    ).toBeUndefined();
  });

  test('an unmeasured report keeps null numbers and explains why', () => {
    const report = firecrawlCreditReport('team', { ...usage, planCredits: 500_000 }, cutoff);
    expect(report).toMatchObject({
      account: 'team',
      measured: false,
      plan: 'unknown',
      limitCredits: null,
      usedCredits: null,
      remainingCredits: null,
      headroomPercent: null,
      window: null,
    });
    expect(report.reason).toBeString();
    expect(firecrawlCreditReport('team', usage, cutoff)).toMatchObject({
      measured: true,
      plan: 'free',
      limitCredits: 1_000,
      usedCredits: 750,
      remainingCredits: 250,
      headroomPercent: 25,
    });
  });
});
