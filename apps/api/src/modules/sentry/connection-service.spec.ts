import { describe, expect, test } from 'bun:test';
import type { SentryAccountDocument } from './account';
import { SentryConnectionService } from './connection-service';
import { SentryConnectionError } from './errors';

const document: SentryAccountDocument = {
  account: 'apps',
  token: 'fixture-sentry-auth-token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SentryConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new SentryConnectionService();
    const scoped = { ...document, scope: { organization: 'fixture-org' } };
    const result = service.connect(scoped, { account: 'apps', sentryAuthToken: 'another-token' });
    expect(result.document.scope).toEqual({ organization: 'fixture-org' });
  });

  test('connect refuses a reserved account label and a short token', () => {
    const service = new SentryConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'default',
        sentryAuthToken: 'fixture-sentry-auth-token',
      }),
    ).toThrow(SentryConnectionError);
    expect(() => service.connect(undefined, { account: 'apps', sentryAuthToken: 'short' })).toThrow(
      SentryConnectionError,
    );
  });

  test('the scope is validated before it is stored', () => {
    const service = new SentryConnectionService();
    expect(() => service.setScope(document, { organization: 'not an org' })).toThrow(
      SentryConnectionError,
    );
    expect(service.setScope(document, { organization: 'fixture-org' }).document.scope).toEqual({
      organization: 'fixture-org',
    });
    expect(service.setScope(document, {}).document.scope).toEqual({});
  });

  test('verify accepts a working token and counts the visible organizations', async () => {
    const service = new SentryConnectionService({
      fetch: async () => json([{ id: '2', slug: 'fixture-org' }]),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: 'Sentry accepted the token; 1 organization(s) are visible.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('verify calls a 401 a rejection and a 429 unavailable, never the reverse', async () => {
    const unauthorized = new SentryConnectionService({
      fetch: async () => json({ detail: 'Invalid token' }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new SentryConnectionService({
      fetch: async () => json({ detail: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('verify rejects a scope the token cannot see', async () => {
    const service = new SentryConnectionService({
      fetch: async () => json([{ id: '2', slug: 'other-org' }]),
    });
    expect(
      await service.verify({ ...document, scope: { organization: 'fixture-org' } }),
    ).toMatchObject({ state: 'rejected', message: 'The token sees no organization fixture-org.' });
  });
});
