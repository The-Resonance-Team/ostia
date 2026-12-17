import { describe, expect, test } from 'bun:test';
import { firecrawlPoolScope } from '../../src/modules/firecrawl/connection/scope';
import {
  firecrawlCreditReport,
  readFirecrawlCreditUsage,
} from '../../src/modules/firecrawl/products/credit-usage';
import { firecrawlFallback } from '../../src/modules/firecrawl/products/eligibility';
import { FirecrawlSearch } from '../../src/modules/firecrawl/products/search';
import { FIRECRAWL_FIXTURE, firecrawlUpstream } from '../support/fixtures/firecrawl-upstream';

const cutoff = Date.parse('2026-12-15T00:00:00.000Z');

describe('Firecrawl upstream replay', () => {
  test('a healthy answer measures the free plan and one search keeps its contract', async () => {
    const upstream = firecrawlUpstream('ok');
    const usage = await readFirecrawlCreditUsage({
      apiKey: FIRECRAWL_FIXTURE.key,
      fetch: upstream.fetch,
    });
    expect(firecrawlCreditReport('team', usage, cutoff)).toMatchObject({
      measured: true,
      plan: 'free',
      limitCredits: 1_000,
      usedCredits: 250,
      remainingCredits: 750,
      headroomPercent: 75,
    });

    const result = await new FirecrawlSearch({ fetch: upstream.fetch }).act(
      FIRECRAWL_FIXTURE.key,
      'team',
      { query: 'bun sqlite', limit: 1 },
    );
    expect(result).toMatchObject({
      account: 'team',
      searchId: 'search-fixture-1',
      creditsUsed: 2,
      results: [{ url: 'https://example.test/one', title: 'One' }],
    });
    expect(upstream.requests.map(({ url }) => new URL(url).pathname)).toEqual([
      '/v2/team/credit-usage',
      '/v2/search',
    ]);
  });

  test('two keys share the conservative pool because the credit answer has no team identity', async () => {
    const upstream = firecrawlUpstream('ok');
    const first = await readFirecrawlCreditUsage({
      apiKey: FIRECRAWL_FIXTURE.key,
      fetch: upstream.fetch,
    });
    const second = await readFirecrawlCreditUsage({
      apiKey: FIRECRAWL_FIXTURE.otherKey,
      fetch: upstream.fetch,
    });
    expect(
      firecrawlPoolScope({
        planWindow: { startsAt: first.billingPeriodStart!, endsAt: first.billingPeriodEnd! },
      }).scope,
    ).toBe(
      firecrawlPoolScope({
        planWindow: { startsAt: second.billingPeriodStart!, endsAt: second.billingPeriodEnd! },
      }).scope,
    );
  });

  test('a 401 is a rejection and a 429 replays only onto a separate pool', async () => {
    const denied = firecrawlUpstream('unauthorized');
    const unauthorized = await new FirecrawlSearch({ fetch: denied.fetch })
      .act(FIRECRAWL_FIXTURE.key, 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(firecrawlFallback([], unauthorized).replay).toBe('blocked');

    const limited = firecrawlUpstream('rate-limit');
    const rateLimited = await new FirecrawlSearch({ fetch: limited.fetch })
      .act(FIRECRAWL_FIXTURE.key, 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(
      firecrawlFallback(
        [{ account: 'other', pool: 'firecrawl:team:b', headroomPercent: 50 }],
        rateLimited,
        [{ account: 'team', pool: 'primary:firecrawl:search', headroomPercent: 75 }],
      ).replay,
    ).toBe('allowed');
  });

  test('a timeout is ambiguous and never replays', async () => {
    const upstream = firecrawlUpstream('timeout');
    const timedOut = await new FirecrawlSearch({ fetch: upstream.fetch, timeoutMs: 10 })
      .act(FIRECRAWL_FIXTURE.key, 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(
      firecrawlFallback(
        [{ account: 'other', pool: 'firecrawl:team:b', headroomPercent: 50 }],
        timedOut,
      ).replay,
    ).toBe('blocked');
  });

  test('a success:false answer is a failure, not an empty result', async () => {
    const upstream = firecrawlUpstream('success-false');
    await expect(
      new FirecrawlSearch({ fetch: upstream.fetch }).act(FIRECRAWL_FIXTURE.key, 'team', {
        query: 'x',
      }),
    ).rejects.toThrow(/Query is required/u);
  });
});
