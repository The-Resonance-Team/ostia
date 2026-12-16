import { describe, expect, test } from 'bun:test';
import {
  CloudflareApiError,
  cloudflareRequest,
  isCloudflareAmbiguousFailure,
  isCloudflarePermissionRejection,
  type CloudflareFetch,
} from './http';

function respond(answer: () => Response | Promise<Response>) {
  return async (): Promise<Response> => answer();
}

async function failure(fetchImpl: CloudflareFetch, timeoutMs = 1_000) {
  return await cloudflareRequest({
    fetchImpl,
    url: 'https://api.cloudflare.com/client/v4/accounts',
    token: 'fixture-token',
    operation: 'Test call',
    timeoutMs,
  }).catch((error: unknown) => error);
}

describe('Cloudflare HTTP classification', () => {
  test('a successful envelope returns its result and pagination', async () => {
    const page = await cloudflareRequest({
      fetchImpl: respond(
        () =>
          new Response(
            JSON.stringify({ success: true, result: [1], result_info: { total_pages: 1 } }),
            { status: 200 },
          ),
      ),
      url: 'https://api.cloudflare.com/client/v4/accounts',
      token: 'fixture-token',
      operation: 'Test call',
    });
    expect(page.result).toEqual([1]);
    expect(page.resultInfo).toEqual({ total_pages: 1 });
  });

  test('401 and 403 are explicit rejections', async () => {
    for (const status of [401, 403]) {
      const error = await failure(respond(() => new Response('{}', { status })));
      expect(error).toBeInstanceOf(CloudflareApiError);
      expect(isCloudflarePermissionRejection(error)).toBe(true);
      expect(isCloudflareAmbiguousFailure(error)).toBe(false);
    }
  });

  test('429, 5xx, malformed and network faults are ambiguous', async () => {
    const answers = [
      respond(() => new Response('{}', { status: 429 })),
      respond(() => new Response('{}', { status: 503 })),
      respond(() => new Response('not json', { status: 200 })),
      respond(() => Promise.reject(new Error('connection reset'))),
    ];
    for (const fetchImpl of answers) {
      const error = await failure(fetchImpl);
      expect(isCloudflareAmbiguousFailure(error)).toBe(true);
      expect(isCloudflarePermissionRejection(error)).toBe(false);
    }
  });

  test('a success:false envelope is an upstream failure with its message', async () => {
    const error = await failure(
      respond(
        () =>
          new Response(
            JSON.stringify({ success: false, errors: [{ code: 1000, message: 'Bad thing' }] }),
            { status: 200 },
          ),
      ),
    );
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
    expect((error as Error).message).toContain('1000 Bad thing');
  });

  test('a timeout is classified from the abort, not from the error name', async () => {
    const error = await failure(
      (_input?: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        }),
      10,
    );
    expect((error as CloudflareApiError).kind).toBe('timeout');
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
  });
});
