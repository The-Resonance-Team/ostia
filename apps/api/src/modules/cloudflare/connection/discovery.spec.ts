import { describe, expect, test } from 'bun:test';
import { discoverCloudflareAccounts, inspectCloudflareToken } from './discovery';
import { isCloudflareAmbiguousFailure, isCloudflarePermissionRejection } from './http';

const A = 'a'.repeat(32);

const envelope = (result: unknown, info?: Record<string, unknown>) =>
  new Response(JSON.stringify({ success: true, result, ...(info && { result_info: info }) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('Cloudflare discovery pagination', () => {
  test('a repeated page is malformed, not an empty success', async () => {
    const error = await discoverCloudflareAccounts('fixture-token', {
      fetch: async () =>
        envelope([{ id: A, name: 'One' }], { page: 1, total_pages: 5, per_page: 1 }),
    }).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain('repeated a page');
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
    expect(isCloudflarePermissionRejection(error)).toBe(false);
  });

  test('an invalid account entry is malformed', async () => {
    const error = await discoverCloudflareAccounts('fixture-token', {
      fetch: async () => envelope([{ id: 'not-an-id', name: 'One' }]),
    }).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain('invalid account');
  });

  test('a token with no accounts is reported as such, not as a rejection', async () => {
    const error = await discoverCloudflareAccounts('fixture-token', {
      fetch: async () => envelope([]),
    }).catch((caught: unknown) => caught);
    expect((error as Error).message).toContain('no accounts');
    expect(isCloudflarePermissionRejection(error)).toBe(false);
    expect(isCloudflareAmbiguousFailure(error)).toBe(false);
  });
});

describe('Cloudflare token inspection', () => {
  test('a verify rejection is explicit', async () => {
    const result = await inspectCloudflareToken('fixture-token', [A], {
      fetch: async () => new Response('{}', { status: 401 }),
    });
    expect(result.state).toBe('rejected');
  });

  test('a rate limit is ambiguous', async () => {
    const result = await inspectCloudflareToken('fixture-token', [A], {
      fetch: async () => new Response('{}', { status: 429 }),
    });
    expect(result.state).toBe('ambiguous');
  });

  test('unreadable policies leave coverage unknown without rejecting the token', async () => {
    const result = await inspectCloudflareToken('fixture-token', [A], {
      fetch: async (input) =>
        input.endsWith('/verify') ? envelope({ id: A }) : new Response('{}', { status: 403 }),
    });
    expect(result.state).toBe('policy-unavailable');
  });
});
