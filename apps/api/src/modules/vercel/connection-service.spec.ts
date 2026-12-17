import { describe, expect, test } from 'bun:test';
import type { VercelAccountDocument } from './account';
import { VercelConnectionService } from './connection-service';
import { VercelConnectionError } from './errors';

const document: VercelAccountDocument = {
  account: 'apps',
  token: 'fixture-vercel-token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('VercelConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new VercelConnectionService();
    const scoped = { ...document, scope: { teamId: 'team_fixture' } };
    const result = service.connect(scoped, { account: 'apps', vercelToken: 'another-token' });
    expect(result.document.scope).toEqual({ teamId: 'team_fixture' });
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { teamId: 'team_fixture' },
    });
  });

  test('connect refuses a reserved account label and a short token', () => {
    const service = new VercelConnectionService();
    expect(() =>
      service.connect(undefined, { account: 'default', vercelToken: 'fixture-vercel-token' }),
    ).toThrow(VercelConnectionError);
    expect(() => service.connect(undefined, { account: 'apps', vercelToken: 'short' })).toThrow(
      VercelConnectionError,
    );
  });

  test('the scope is validated before it is stored', () => {
    const service = new VercelConnectionService();
    expect(() => service.setScope(document, { teamId: 'not a team' })).toThrow(
      VercelConnectionError,
    );
    expect(
      service.setScope(document, { teamId: 'team_fixture', projectId: 'prj_fixture' }).document
        .scope,
    ).toEqual({
      teamId: 'team_fixture',
      projectId: 'prj_fixture',
    });
  });

  test('verify accepts a working token and names its scope', async () => {
    const service = new VercelConnectionService({
      fetch: async () => json({ deployments: [], pagination: { next: null } }),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify({ ...document, scope: { teamId: 'team_fixture' } })).toMatchObject({
      state: 'verified',
      message: 'Vercel accepted the token for team team_fixture.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('verify calls a 401 a rejection and a 429 unavailable, never the reverse', async () => {
    const unauthorized = new VercelConnectionService({
      fetch: async () => json({ error: { message: 'Invalid token' } }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new VercelConnectionService({
      fetch: async () => json({ error: { message: 'Slow down' } }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new VercelConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('verify reads a scoped project as a rejection when it is not visible', async () => {
    const service = new VercelConnectionService({
      fetch: async () => json({ error: { message: 'Not found' } }, 404),
    });
    expect(
      await service.verify({ ...document, scope: { projectId: 'prj_fixture' } }),
    ).toMatchObject({ state: 'rejected' });
    expect(await service.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
