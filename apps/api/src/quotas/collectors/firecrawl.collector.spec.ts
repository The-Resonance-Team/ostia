import { describe, expect, test } from 'bun:test';
import { firecrawlEvidence } from './firecrawl.collector';

const cutoff = Date.parse('2026-12-15T04:00:00.000Z');
const usage = {
  remainingCredits: 250,
  planCredits: 1_000,
  billingPeriodStart: '2026-12-01T00:00:00.000Z',
  billingPeriodEnd: '2027-01-01T00:00:00.000Z',
};

describe('firecrawlEvidence', () => {
  test('measures used credits for the live free plan window', () => {
    expect(firecrawlEvidence(usage, cutoff)).toMatchObject({
      cutoff,
      metrics: [{ metric: 'credits', unit: 'credits', limit: 1_000, used: 750 }],
    });
  });

  test('rejects a plan that is not the free 1,000 credits', () => {
    expect(firecrawlEvidence({ ...usage, planCredits: 500_000 }, cutoff)).toBeUndefined();
    expect(firecrawlEvidence({ ...usage, planCredits: undefined }, cutoff)).toBeUndefined();
  });

  test('rejects a balance outside the plan', () => {
    expect(firecrawlEvidence({ ...usage, remainingCredits: -1 }, cutoff)).toBeUndefined();
    expect(firecrawlEvidence({ ...usage, remainingCredits: 1_001 }, cutoff)).toBeUndefined();
  });

  test('rejects a billing period that does not contain the cutoff', () => {
    expect(
      firecrawlEvidence({ ...usage, billingPeriodEnd: '2026-12-14T00:00:00.000Z' }, cutoff),
    ).toBeUndefined();
    expect(firecrawlEvidence({ ...usage, billingPeriodStart: null }, cutoff)).toBeUndefined();
  });
});
