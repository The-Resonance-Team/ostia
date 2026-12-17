import { describe, expect, test } from 'bun:test';
import { Context7ApiError, context7Replay } from '../connection/errors';
import {
  CONTEXT7_DOCUMENTATION_CONTRACT,
  Context7Documentation,
  mapContext7Snippets,
  readContext7Documentation,
} from './documentation';
import { context7BalancedGrant } from './grant';

function serve(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('Context7 documentation contract', () => {
  test('the balanced contract is one operation with its own query cap', () => {
    expect(CONTEXT7_DOCUMENTATION_CONTRACT).toMatchObject({
      operation: 'search-documentation',
      queryMaxLength: 4_096,
      limit: { min: 1, max: 25, default: 5 },
    });
    expect(readContext7Documentation({ query: 'bun sqlite' })).toEqual({
      query: 'bun sqlite',
      limit: 5,
    });
    expect(() => readContext7Documentation({ query: 'x'.repeat(4_097) })).toThrow(/4096/u);
    expect(() => readContext7Documentation({ query: 'bun', limit: 26 })).toThrow(
      /between 1 and 25/u,
    );
  });

  test('the balanced grant keeps one Provider, service and operation', () => {
    expect(
      context7BalancedGrant({
        id: 'context7.documentation.balanced-control',
        provider: 'context7',
        service: 'documentation',
        template: 'search-documentation',
        mode: 'balanced',
      }),
    ).toEqual({
      id: 'context7.documentation.balanced-control',
      provider: 'context7',
      service: 'documentation',
      operation: 'search-documentation',
    });
    expect(
      context7BalancedGrant({
        id: 'context7.documentation.balanced-control',
        provider: 'context7',
        service: 'documentation',
        template: 'search-documentation',
        mode: 'single-account',
      }),
    ).toBeUndefined();
    expect(
      context7BalancedGrant({
        id: 'context7.documentation.balanced-control',
        provider: 'firecrawl',
        service: 'documentation',
        template: 'search-documentation',
        mode: 'balanced',
      }),
    ).toBeUndefined();
    expect(
      context7BalancedGrant({
        id: 'context7.documentation.balanced-control',
        provider: 'context7',
        service: 'search',
        template: 'search-documentation',
        mode: 'balanced',
      }),
    ).toBeUndefined();
  });

  test('a no_documentation_found answer is empty, not a failure', async () => {
    const { fetch } = serve(() =>
      Response.json({ error: 'no_documentation_found' }, { status: 404 }),
    );
    const result = await new Context7Documentation({ fetch }).search(
      'ctx7-fixture-key',
      'default',
      { query: 'unknown topic' },
    );
    expect(result).toEqual({ account: 'default', empty: true, results: [] });
  });

  test('another 404 is a failure with its status', async () => {
    const { fetch } = serve(() => Response.json({ error: 'not_found' }, { status: 404 }));
    const error = await new Context7Documentation({ fetch })
      .search('ctx7-fixture-key', 'default', { query: 'x' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Context7ApiError);
    expect((error as Context7ApiError).status).toBe(404);
  });

  test('snippets merge info and code entries by rank and drop empty ones', () => {
    expect(
      mapContext7Snippets({
        infoSnippets: [{ rank: 2, title: 'Info', content: 'second' }, 'plain'],
        codeSnippets: [
          { rank: 1, codeTitle: 'Code', codeList: [{ code: 'const a = 1;' }] },
          { rank: 3, nothing: true },
        ],
      }),
    ).toEqual([
      { title: 'Code', content: 'const a = 1;' },
      { title: 'Info', content: 'second' },
      { content: 'plain' },
    ]);
  });

  test('the search sends the query, refuses redirects and slices by limit', async () => {
    const { calls, fetch } = serve(() =>
      Response.json({
        infoSnippets: [
          { rank: 1, title: 'A', content: 'a' },
          { rank: 2, title: 'B', content: 'b' },
        ],
      }),
    );
    const result = await new Context7Documentation({ fetch }).search(
      'ctx7-fixture-key',
      'default',
      { query: 'bun', limit: 1 },
    );
    expect(result.results).toEqual([{ title: 'A', content: 'a' }]);
    expect(calls[0]?.url).toContain('/v3/search?');
    expect(calls[0]?.url).toContain('query=bun');
    expect(calls[0]?.init?.redirect).toBe('error');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(
      'Bearer ctx7-fixture-key',
    );
  });

  test('401/403 stop, 429 retries and exhausts, a timeout stops as ambiguous', async () => {
    const denied = await new Context7Documentation({
      fetch: async () => new Response('{}', { status: 401 }),
    })
      .search('ctx7-fixture-key', 'default', { query: 'x' })
      .catch((error: unknown) => error);
    expect(context7Replay(denied)).toMatchObject({ action: 'stop', markLedgerExhausted: false });
    const limited = await new Context7Documentation({
      fetch: async () => new Response('{}', { status: 429 }),
    })
      .search('ctx7-fixture-key', 'default', { query: 'x' })
      .catch((error: unknown) => error);
    expect(context7Replay(limited)).toMatchObject({ action: 'retry', markLedgerExhausted: true });
    const timedOut = await new Context7Documentation({
      fetch: () => {
        const error = new Error('timed out');
        error.name = 'TimeoutError';
        throw error;
      },
    })
      .search('ctx7-fixture-key', 'default', { query: 'x' })
      .catch((error: unknown) => error);
    expect(context7Replay(timedOut)).toMatchObject({ action: 'stop', markLedgerExhausted: false });
    expect(context7Replay(new Error('unknown')).action).toBe('stop');
  });
});
