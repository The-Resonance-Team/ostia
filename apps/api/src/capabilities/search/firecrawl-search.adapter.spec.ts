import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { FirecrawlSearchAdapter } from './firecrawl-search.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const FIRECRAWL_OK = { firecrawlApiKey: 'fake-firecrawl-key' };

describe('FirecrawlSearchAdapter', () => {
  test('lists the team account with a Bearer token and reads its credit headroom', async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        });
        return json({
          success: true,
          data: {
            remainingCredits: 125000,
            planCredits: 500000,
            billingPeriodStart: '2025-01-01T00:00:00Z',
            billingPeriodEnd: '2025-01-31T23:59:59Z',
          },
        });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [{ id: 'team', kind: 'firecrawl-account', name: 'Firecrawl team' }],
      headroom: 25,
    });
    expect(requests).toEqual([
      {
        url: 'https://api.firecrawl.dev/v2/team/credit-usage',
        authorization: 'Bearer fake-firecrawl-key',
      },
    ]);
    expect(adapter.provider).toBe('firecrawl');
    expect(adapter.capability).toBe('search');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /firecrawl is not configured for "search": missing firecrawlApiKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async () => json({ success: false, error: 'Unauthorized' }, 401),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Firecrawl credit usage failed with 401 .*: Unauthorized/,
    );
  });

  test('a success: false body with a 200 status is still an error', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async () => json({ success: false, error: 'Could not find credit usage information' }),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Firecrawl credit usage failed: Could not find credit usage information/,
    );
  });

  test('act() searches with POST /search and reports the count and ids', async () => {
    const requests: {
      url: string;
      method?: string;
      authorization: string | null;
      body: unknown;
    }[] = [];
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          method: init?.method,
          authorization: new Headers(init?.headers).get('authorization'),
          body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        });
        return json({
          success: true,
          id: 'search-job-1',
          creditsUsed: 2,
          data: {
            web: [
              { url: 'https://example.dev/a', title: 'A' },
              { url: 'https://example.dev/b', title: 'B' },
            ],
          },
        });
      },
    });

    expect(await adapter.act?.({ query: 'bun sqlite', limit: 5 })).toEqual({
      delivery: 'search-job-1',
      detail: {
        count: 2,
        ids: ['https://example.dev/a', 'https://example.dev/b'],
        results: [
          { url: 'https://example.dev/a', title: 'A' },
          { url: 'https://example.dev/b', title: 'B' },
        ],
        creditsUsed: 2,
      },
    });
    expect(requests).toEqual([
      {
        url: 'https://api.firecrawl.dev/v2/search',
        method: 'POST',
        authorization: 'Bearer fake-firecrawl-key',
        body: { query: 'bun sqlite', limit: 5 },
      },
    ]);
  });

  test('act() without a query is a clear error and never touches the network', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({ query: '  ' })).rejects.toThrow(
      /search act\(\) needs a non-empty query/,
    );
  });

  test('act() without a credential is a clear not-configured error', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({ query: 'hello' })).rejects.toThrow(
      /firecrawl is not configured for "search": missing firecrawlApiKey/,
    );
  });

  test('act() surfaces a Provider error with its status and message', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async () => json({ success: false, error: 'Rate limit exceeded' }, 429),
    });

    await expect(adapter.act?.({ query: 'hello' })).rejects.toThrow(
      /Firecrawl search failed with 429 .*: Rate limit exceeded/,
    );
  });

  test('act() treats a success: false body as an error, not an empty success', async () => {
    const adapter = new FirecrawlSearchAdapter({
      credentials: credentials(FIRECRAWL_OK),
      fetch: async () => json({ success: false, error: 'Invalid query' }),
    });

    await expect(adapter.act?.({ query: 'hello' })).rejects.toThrow(
      /Firecrawl search failed: Invalid query/,
    );
  });
});
