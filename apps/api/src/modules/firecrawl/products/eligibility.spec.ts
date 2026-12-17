import { describe, expect, test } from 'bun:test';
import type { FirecrawlCreditReport } from '@ostia/contracts';
import { FirecrawlApiError } from '../connection/errors';
import { firecrawlFallback, firecrawlEligibility } from './eligibility';
import { firecrawlBalancedGrant } from './grant';

function report(overrides: Partial<FirecrawlCreditReport> = {}): FirecrawlCreditReport {
  return {
    account: 'team',
    measured: true,
    plan: 'free',
    limitCredits: 1_000,
    usedCredits: 250,
    remainingCredits: 750,
    headroomPercent: 75,
    window: { startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z' },
    collectedAt: '2026-12-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('Firecrawl eligibility and fallback', () => {
  test('only a measured, positive allowance is ready', () => {
    expect(firecrawlEligibility(undefined)).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'no-credentials',
    });
    expect(firecrawlEligibility(report({ measured: false, headroomPercent: null }))).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'no-verified-allowance',
    });
    expect(firecrawlEligibility(report({ headroomPercent: 0 }))).toEqual({
      operation: 'act',
      eligible: false,
      reason: 'allowance-exhausted',
    });
    expect(firecrawlEligibility(report())).toEqual({
      operation: 'act',
      eligible: true,
      reason: 'ready',
    });
  });

  test('a 429 never falls back onto the same shared pool', () => {
    const first = { account: 'one', pool: 'primary:firecrawl:search', headroomPercent: 75 };
    const second = { account: 'two', pool: 'primary:firecrawl:search', headroomPercent: 60 };
    const plan = firecrawlFallback(
      [first, second],
      new FirecrawlApiError('rate-limited', 'limited'),
      [first],
    );
    expect(plan).toMatchObject({ candidates: [], replay: 'blocked', markPoolExhausted: true });
  });

  test('a 429 may move to a proven separate pool', () => {
    const first = { account: 'one', pool: 'firecrawl:team:a', headroomPercent: 75 };
    const second = { account: 'two', pool: 'firecrawl:team:b', headroomPercent: 60 };
    const plan = firecrawlFallback(
      [first, second],
      new FirecrawlApiError('rate-limited', 'limited'),
      [first],
    );
    expect(plan.candidates).toEqual([second]);
    expect(plan.replay).toBe('allowed');
  });

  test('an ambiguous failure never replays, even to another pool', () => {
    const second = { account: 'two', pool: 'firecrawl:team:b', headroomPercent: 60 };
    const plan = firecrawlFallback([second], new FirecrawlApiError('timeout', 'timed out'));
    expect(plan.candidates).toEqual([]);
    expect(plan.replay).toBe('blocked');
    expect(plan.reason).toMatch(/unknown/u);
  });

  test('the balanced grant keeps one Provider, service and operation', () => {
    expect(
      firecrawlBalancedGrant({
        id: 'firecrawl.search.balanced-control',
        provider: 'firecrawl',
        service: 'search',
        template: 'search-web',
        mode: 'balanced',
      }),
    ).toEqual({
      id: 'firecrawl.search.balanced-control',
      provider: 'firecrawl',
      service: 'search',
      operation: 'search-web',
    });
    expect(
      firecrawlBalancedGrant({
        id: 'firecrawl.search.balanced-control',
        provider: 'firecrawl',
        service: 'search',
        template: 'search-web',
        mode: 'single-account',
      }),
    ).toBeUndefined();
    expect(
      firecrawlBalancedGrant({
        id: 'firecrawl.search.balanced-control',
        provider: 'firecrawl',
        service: 'agent',
        template: 'search-web',
        mode: 'balanced',
      }),
    ).toBeUndefined();
  });
});
