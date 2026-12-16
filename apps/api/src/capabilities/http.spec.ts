import { describe, expect, test } from 'bun:test';
import {
  cloudflarePage,
  cloudflarePages,
  errorMessage,
  headroomPercent,
  jsonResult,
  nextPageUrl,
  ProviderHttpError,
} from './http';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Cloudflare token fallback', () => {
  const candidates = [{ value: 'first-token' }, { value: 'second-token' }];

  test('restores pagination from the first page when a token loses access', async () => {
    const attempts: string[] = [];
    const resources = await cloudflarePages(candidates, async (auth) => {
      const page = async (pageNumber: number) =>
        cloudflarePage<string>(
          async (_url, init) => {
            const token = new Headers(init?.headers).get('authorization')?.slice(7);
            attempts.push(`${token}/${pageNumber}`);
            return token === 'first-token' && pageNumber === 2
              ? json({ success: false }, 403)
              : json({ success: true, result: `${token}/${pageNumber}` });
          },
          'https://api.cloudflare.com/client/v4/example',
          auth,
          'List resources',
        );
      return [(await page(1)).result, (await page(2)).result];
    });

    expect(attempts).toEqual([
      'first-token/1',
      'first-token/2',
      'second-token/1',
      'second-token/2',
    ]);
    expect(resources).toEqual(['second-token/1', 'second-token/2']);
  });

  test('a write with an ambiguous upstream error is sent once', async () => {
    const attempts: string[] = [];
    await expect(
      cloudflarePage(
        async (_url, init) => {
          attempts.push(new Headers(init?.headers).get('authorization')!);
          return json({ success: false }, 502);
        },
        'https://api.cloudflare.com/client/v4/example',
        candidates,
        'Create resource',
        {
          method: 'POST',
        },
      ),
    ).rejects.toThrow(/502/);
    expect(attempts).toEqual(['Bearer first-token']);
  });

  test('routes overlapping credentials by operation and falls back after access is revoked', async () => {
    const auth = [
      { value: 'broad-token', permissions: 8, primary: true, evidenceKey: 'overlap/broad' },
      { value: 'targeted-token', permissions: 1, evidenceKey: 'overlap/targeted' },
    ];
    const attempts: string[] = [];
    let writer = 'targeted-token';
    const call = (method: string, resource = 'example') =>
      cloudflarePage(
        async (_url, init) => {
          const token = new Headers(init?.headers).get('authorization')!.slice(7);
          attempts.push(token);
          return method === 'GET' || token === writer
            ? json({ success: true, result: token })
            : json({ success: false }, 403);
        },
        `https://api.cloudflare.com/client/v4/${resource}`,
        auth,
        'Cloudflare resource operation',
        { method },
      );
    expect((await call('GET')).result).toBe('broad-token');
    expect((await call('POST')).result).toBe('targeted-token');
    expect(attempts.splice(0)).toEqual(['broad-token', 'broad-token', 'targeted-token']);
    await call('POST');
    expect(attempts.splice(0)).toEqual(['targeted-token']);
    await call('POST', 'different-resource');
    expect(attempts.splice(0)).toEqual(['broad-token', 'targeted-token']);
    writer = 'broad-token';
    expect((await call('POST')).result).toBe('broad-token');
    expect(attempts).toEqual(['targeted-token', 'broad-token']);
  });
});

describe('jsonResult', () => {
  test('returns the parsed body of a 2xx JSON answer', async () => {
    expect(await jsonResult<{ ok: boolean }>(json({ ok: true }), 'Provider call')).toEqual({
      ok: true,
    });
  });

  test('a 200 HTML body is an error, not an undefined success', async () => {
    const response = new Response('<!doctype html><h1>Bad gateway</h1>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });

    await expect(jsonResult(response, 'Provider call')).rejects.toThrow(
      /Provider call failed: the answer was not JSON/,
    );
  });

  test('a 502 HTML body is a ProviderHttpError with the status and no message', async () => {
    const response = new Response('<html>Bad gateway</html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    });

    const error = await jsonResult(response, 'Provider call').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).status).toBe(502);
    expect((error as Error).message).toMatch(/Provider call failed with 502 .*: no error message/);
  });

  test('a truncated JSON body is an error, not an undefined success', async () => {
    const response = new Response('{"result": "cut off', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

    await expect(jsonResult(response, 'Provider call')).rejects.toThrow(
      /Provider call failed: the answer was not JSON/,
    );
  });

  test('a JSON error body surfaces the status and the Provider message', async () => {
    const response = json({ error: 'rate limited' }, 429);

    await expect(jsonResult(response, 'Provider call')).rejects.toThrow(
      /Provider call failed with 429 .*: rate limited/,
    );
  });

  test('the thrown error carries the HTTP status', async () => {
    const error = await jsonResult(json({ error: 'slow down' }, 429), 'Provider call').catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).status).toBe(429);
    expect((error as ProviderHttpError).name).toBe('ProviderHttpError');
  });
});

describe('errorMessage', () => {
  test('the first string error field wins: error, then message, then detail', () => {
    expect(errorMessage({ error: 'first', message: 'second', detail: 'third' })).toBe('first');
    expect(errorMessage({ message: 'second', detail: 'third' })).toBe('second');
    expect(errorMessage({ detail: 'third' })).toBe('third');
  });

  test('a nested body is searched too', () => {
    expect(errorMessage({ error: { message: 'nested' } })).toBe('nested');
    expect(errorMessage({ detail: { error: { detail: 'deep' } } })).toBe('deep');
  });

  test('a plain string body is the message, an empty one is not', () => {
    expect(errorMessage('quota exceeded')).toBe('quota exceeded');
    expect(errorMessage('')).toBe('no error message');
    expect(errorMessage(undefined)).toBe('no error message');
    expect(errorMessage({})).toBe('no error message');
  });
});

describe('headroomPercent', () => {
  test('is the floored percentage left, clamped to 0-100', () => {
    expect(headroomPercent(0, 100)).toBe(100);
    expect(headroomPercent(1, 3)).toBe(66);
    expect(headroomPercent(150, 100)).toBe(0);
  });

  test('is unknown when the limit is not positive', () => {
    expect(headroomPercent(0, 0)).toBe('unknown');
    expect(headroomPercent(0, -1)).toBe('unknown');
    expect(headroomPercent(0, Number.NaN)).toBe('unknown');
  });
});

describe('nextPageUrl', () => {
  test('reads the rel="next" URL from the Link header', () => {
    expect(
      nextPageUrl('<https://sentry.io/api/0/projects/?cursor=1>; rel="next"; results="true"'),
    ).toBe('https://sentry.io/api/0/projects/?cursor=1');
  });

  test('is undefined on the last page or without a header', () => {
    expect(nextPageUrl(null)).toBeUndefined();
    expect(
      nextPageUrl('<https://sentry.io/api/0/projects/?cursor=2>; rel="next"; results="false"'),
    ).toBeUndefined();
    expect(nextPageUrl('<https://sentry.io/api/0/projects/>; rel="previous"')).toBeUndefined();
  });
});
