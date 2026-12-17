import { describe, expect, test } from 'bun:test';
import type { TursoAccountDocument } from './account';
import { TursoConnectionService } from './connection-service';
import { TursoConnectionError } from './errors';

const document: TursoAccountDocument = {
  account: 'apps',
  apiToken: 'turso_fixture_platform_token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('TursoConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new TursoConnectionService();
    const scoped = { ...document, scope: { organizationSlug: 'xiro' } };
    const result = service.connect(scoped, { account: 'apps', tursoApiToken: 'turso_next_token' });
    expect(result.document.scope).toEqual({ organizationSlug: 'xiro' });
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { organizationSlug: 'xiro' },
    });
  });

  test('the scope is validated before it is stored', () => {
    const service = new TursoConnectionService();
    expect(() => service.setScope(document, { organizationSlug: 'Not A Slug' })).toThrow(
      TursoConnectionError,
    );
    expect(service.setScope(document, { organizationSlug: 'hub' }).document.scope).toEqual({
      organizationSlug: 'hub',
    });
  });

  test('verify accepts a working token and reports the visible organizations', async () => {
    const service = new TursoConnectionService({
      fetch: async () => json([{ name: 'personal', slug: 'xiro' }]),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toEqual({
      state: 'verified',
      message: 'Turso accepted the token; 1 organization(s) are visible.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('a scoped organization the token cannot see is a rejection', async () => {
    const service = new TursoConnectionService({
      fetch: async () => json([{ name: 'personal', slug: 'xiro' }]),
    });
    expect(await service.verify({ ...document, scope: { organizationSlug: 'hub' } })).toMatchObject(
      { state: 'rejected' },
    );
  });

  test('401 is a rejection; 403 is too; 429 and a timeout are unavailable', async () => {
    for (const status of [401, 403]) {
      const service = new TursoConnectionService({
        fetch: async () => json({ error: 'denied' }, status),
      });
      expect(await service.verify(document)).toMatchObject({ state: 'rejected' });
    }
    const limited = new TursoConnectionService({
      fetch: async () => json({ error: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new TursoConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
