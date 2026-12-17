import { describe, expect, test } from 'bun:test';
import type { NeonAccountDocument } from './account';
import { NeonConnectionService } from './connection-service';
import { NeonConnectionError } from './errors';

const document: NeonAccountDocument = {
  account: 'apps',
  apiKey: 'napi_fixture_key',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('NeonConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new NeonConnectionService();
    const scoped = { ...document, scope: { organizationId: 'org-spring-garden-12345' } };
    const result = service.connect(scoped, { account: 'apps', neonApiKey: 'napi_next_key' });
    expect(result.document.scope).toEqual({ organizationId: 'org-spring-garden-12345' });
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { organizationId: 'org-spring-garden-12345' },
    });
  });

  test('connect refuses a reserved account label and a short key', () => {
    const service = new NeonConnectionService();
    expect(() =>
      service.connect(undefined, { account: 'default', neonApiKey: 'napi_fixture_key' }),
    ).toThrow(NeonConnectionError);
    expect(() => service.connect(undefined, { account: 'apps', neonApiKey: 'short' })).toThrow(
      NeonConnectionError,
    );
  });

  test('the scope is validated before it is stored', () => {
    const service = new NeonConnectionService();
    expect(() => service.setScope(document, { projectId: 'Not A Project' })).toThrow(
      NeonConnectionError,
    );
    expect(service.setScope(document, { projectId: 'shiny-wind-028834' }).document.scope).toEqual({
      projectId: 'shiny-wind-028834',
    });
  });

  test('verify accepts a working key and reports the visible projects', async () => {
    const service = new NeonConnectionService({
      fetch: async () => json({ projects: [{ id: 'p1', name: 'app', org_id: 'org-a' }] }),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: 'Neon accepted the key; 1 project(s) are visible.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('verify calls a 401 a rejection and a 429 unavailable, never the reverse', async () => {
    const unauthorized = new NeonConnectionService({
      fetch: async () => json({ message: 'invalid api key' }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new NeonConnectionService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new NeonConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('verify proves an organization scope is visible', async () => {
    const service = new NeonConnectionService({
      fetch: async () => json({ projects: [{ id: 'p1', org_id: 'org-other' }] }),
    });
    expect(
      await service.verify({ ...document, scope: { organizationId: 'org-spring-garden-12345' } }),
    ).toMatchObject({ state: 'rejected' });
  });
});
