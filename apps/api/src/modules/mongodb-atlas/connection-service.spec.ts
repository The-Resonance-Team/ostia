import { describe, expect, test } from 'bun:test';
import type { AtlasAccountDocument } from './account';
import { AtlasConnectionService } from './connection-service';
import { AtlasConnectionError } from './errors';

const document: AtlasAccountDocument = {
  account: 'apps',
  publicKey: 'fixture-public',
  privateKey: 'fixture-private',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A fake that answers the Digest challenge once, then the handler. */
function atlasFetch(handler: (url: URL) => Response = () => json({ results: [] })) {
  const requests: { url: string; authorization: string | null }[] = [];
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const authorization = new Headers(init?.headers).get('authorization');
    requests.push({ url: input, authorization });
    if (authorization === null)
      return new Response(JSON.stringify({ error: 401, detail: 'You are not authorized.' }), {
        status: 401,
        headers: {
          'www-authenticate':
            'Digest realm="MMS Public API", nonce="dcdd0fdcfb0d4a2b", qop="auth", algorithm=MD5',
        },
      });
    return handler(new URL(input));
  };
  return { fetch, requests };
}

describe('AtlasConnectionService', () => {
  test('connect keeps the existing scope and validates the project id', () => {
    const service = new AtlasConnectionService();
    const scoped = { ...document, scope: { projectId: '5e2211c17a3e5a48f5497de3' } };
    const result = service.connect(scoped, {
      account: 'apps',
      mongodbAtlasPublicKey: 'next-public',
      mongodbAtlasPrivateKey: 'next-private',
    });
    expect(result.document.scope).toEqual({ projectId: '5e2211c17a3e5a48f5497de3' });
    expect(() => service.setScope(document, { projectId: 'not-an-object-id' })).toThrow(
      AtlasConnectionError,
    );
  });

  test('verify answers the Digest challenge and accepts the key', async () => {
    const atlas = atlasFetch(() => json({ results: [{ id: 'p1' }], totalCount: 1 }));
    const service = new AtlasConnectionService({
      fetch: atlas.fetch,
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(atlas.requests[1]?.authorization?.startsWith('Digest ')).toBe(true);
  });

  test('a 401 without a challenge is a rejection', async () => {
    const service = new AtlasConnectionService({
      fetch: async () => json({ error: 401, detail: 'bad key' }, 401),
    });
    expect(await service.verify(document)).toMatchObject({ state: 'rejected' });
  });

  test('a rate limit or timeout after the challenge is unavailable', async () => {
    const limited = new AtlasConnectionService({ fetch: atlasFetch(() => json({}, 429)).fetch });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new AtlasConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('a scoped project read is proven by the project answer', async () => {
    const atlas = atlasFetch(() => json({ id: '5e2211c17a3e5a48f5497de3', name: 'app' }));
    const service = new AtlasConnectionService({ fetch: atlas.fetch });
    const result = await service.verify({
      ...document,
      scope: { projectId: '5e2211c17a3e5a48f5497de3' },
    });
    expect(result.state).toBe('verified');
    expect(result.message).toContain('project app');
    expect(atlas.requests[1]?.url).toContain('/groups/5e2211c17a3e5a48f5497de3');
  });
});
