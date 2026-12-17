import { describe, expect, test } from 'bun:test';
import {
  FirecrawlApiError,
  firecrawlReplay,
  isFirecrawlAmbiguousFailure,
  isFirecrawlPermissionRejection,
} from '../connection/errors';
import {
  FIRECRAWL_SEARCH_CONTRACT,
  FirecrawlSearch,
  firecrawlHits,
  firecrawlQuotaCost,
  readFirecrawlSearch,
} from './search';

function serve(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('Firecrawl search contract', () => {
  test('the balanced contract is one operation with its own query limits', () => {
    expect(FIRECRAWL_SEARCH_CONTRACT).toMatchObject({
      operation: 'search-web',
      queryMaxLength: 1_024,
      limit: { min: 1, max: 25, default: 5 },
    });
    expect(readFirecrawlSearch({ query: 'bun' })).toEqual({ query: 'bun', limit: 5 });
    expect(() => readFirecrawlSearch({ query: '' })).toThrow(/query/u);
    expect(() => readFirecrawlSearch({ query: 'x'.repeat(1_025) })).toThrow(/1024/u);
    expect(() => readFirecrawlSearch({ query: 'bun', limit: 0 })).toThrow(/between 1 and 25/u);
    expect(() => readFirecrawlSearch({ query: 'bun', limit: 26 })).toThrow(/between 1 and 25/u);
    expect(() => readFirecrawlSearch({ query: 'bun', limit: 1.5 })).toThrow(/between 1 and 25/u);
  });

  test('the quota hold is two credits per requested result', () => {
    expect(firecrawlQuotaCost({ query: 'bun', limit: 3 })).toBe(6);
    expect(firecrawlQuotaCost({ query: 'bun' })).toBe(10);
  });

  test('a search maps web results and keeps the provider job id', async () => {
    const { calls, fetch } = serve(() =>
      Response.json({
        success: true,
        id: 'job-1',
        creditsUsed: 2,
        data: { web: [{ url: 'https://example.dev/a', title: 'A' }, { title: 'no url' }] },
      }),
    );
    const search = new FirecrawlSearch({ fetch });
    const result = await search.act('fc-fixture-key', 'work', { query: 'bun', limit: 2 });
    expect(result).toEqual({
      account: 'work',
      searchId: 'job-1',
      creditsUsed: 2,
      results: [{ url: 'https://example.dev/a', title: 'A' }, { title: 'no url' }],
    });
    expect(calls[0]?.url).toBe('https://api.firecrawl.dev/v2/search');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ query: 'bun', limit: 2 });
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer fc-fixture-key');
  });

  test('a success:false body is an upstream failure, never an empty success', () => {
    expect(firecrawlHits({ success: false, error: 'bad' })).toEqual([]);
    expect(new FirecrawlApiError('upstream', 'Firecrawl search failed: bad')).toBeInstanceOf(
      FirecrawlApiError,
    );
  });

  test('401 and 403 are rejections; 429, 5xx and a timeout are not', async () => {
    const unauthorized = new FirecrawlSearch({
      fetch: async () => new Response('{}', { status: 401 }),
    });
    const forbidden = new FirecrawlSearch({
      fetch: async () => new Response('{}', { status: 403 }),
    });
    const limited = new FirecrawlSearch({
      fetch: async () => new Response('{}', { status: 429 }),
    });
    const failed = new FirecrawlSearch({
      fetch: async () => new Response('{}', { status: 502 }),
    });
    const timedOut = new FirecrawlSearch({
      fetch: () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      },
    });
    const rejection = await unauthorized
      .act('fc-fixture-key', 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(isFirecrawlPermissionRejection(rejection)).toBe(true);
    const forbiddenError = await forbidden
      .act('fc-fixture-key', 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(isFirecrawlPermissionRejection(forbiddenError)).toBe(true);
    const limitedError = await limited
      .act('fc-fixture-key', 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(isFirecrawlPermissionRejection(limitedError)).toBe(false);
    expect(isFirecrawlAmbiguousFailure(limitedError)).toBe(false);
    const failedError = await failed
      .act('fc-fixture-key', 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(isFirecrawlAmbiguousFailure(failedError)).toBe(true);
    const timeoutError = await timedOut
      .act('fc-fixture-key', 'team', { query: 'x' })
      .catch((error: unknown) => error);
    expect(isFirecrawlAmbiguousFailure(timeoutError)).toBe(true);
  });

  test('only a 429 is replayable; an ambiguous failure stops', () => {
    expect(firecrawlReplay(new FirecrawlApiError('rate-limited', 'limited'))).toMatchObject({
      action: 'retry',
      markPoolExhausted: true,
    });
    for (const kind of ['timeout', 'upstream', 'network', 'malformed'] as const) {
      expect(firecrawlReplay(new FirecrawlApiError(kind, 'failed'))).toMatchObject({
        action: 'stop',
        markPoolExhausted: false,
      });
    }
    expect(firecrawlReplay(new FirecrawlApiError('unauthorized', 'denied')).action).toBe('stop');
    expect(firecrawlReplay(new Error('unknown')).action).toBe('stop');
  });
});
