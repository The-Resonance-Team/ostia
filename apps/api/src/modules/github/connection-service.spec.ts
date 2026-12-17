import { describe, expect, test } from 'bun:test';
import type { GithubAccountDocument } from './account';
import { GithubConnectionService } from './connection-service';
import { GithubConnectionError } from './errors';

const document: GithubAccountDocument = {
  account: 'apps',
  token: 'fixture-github-token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GithubConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new GithubConnectionService();
    const scoped = { ...document, scope: { organization: 'octo-org' } };
    const result = service.connect(scoped, { account: 'apps', githubToken: 'another-token' });
    expect(result.document.scope).toEqual({ organization: 'octo-org' });
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { organization: 'octo-org' },
    });
  });

  test('connect refuses a reserved account label and a short token', () => {
    const service = new GithubConnectionService();
    expect(() =>
      service.connect(undefined, { account: 'default', githubToken: 'fixture-github-token' }),
    ).toThrow(GithubConnectionError);
    expect(() => service.connect(undefined, { account: 'apps', githubToken: 'short' })).toThrow(
      GithubConnectionError,
    );
  });

  test('the scope is validated before it is stored', () => {
    const service = new GithubConnectionService();
    expect(() => service.setScope(document, { organization: 'not an org' })).toThrow(
      GithubConnectionError,
    );
    expect(() => service.setScope(document, { repository: 'no-slash' })).toThrow(
      GithubConnectionError,
    );
    expect(
      service.setScope(document, { organization: 'octo-org', repository: 'octo-org/control' })
        .document.scope,
    ).toEqual({ organization: 'octo-org', repository: 'octo-org/control' });
  });

  test('verify proves the token can read a workflow', async () => {
    const service = new GithubConnectionService({
      fetch: async (input) =>
        String(input).includes('/actions/workflows')
          ? json({ total_count: 0, workflows: [] })
          : json([{ full_name: 'octo-org/control', private: true }]),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: 'GitHub accepted the token and Actions read access for 1 repository(ies).',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('verify calls a 401 a rejection and a 429 unavailable, never the reverse', async () => {
    const unauthorized = new GithubConnectionService({
      fetch: async () => json({ message: 'Bad credentials' }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new GithubConnectionService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new GithubConnectionService({
      fetch: async () => {
        throw new DOMException('timeout', 'TimeoutError');
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('verify rejects a scope with no visible repository', async () => {
    const service = new GithubConnectionService({
      fetch: async () => json([{ full_name: 'octo-org/control' }]),
    });
    expect(await service.verify({ ...document, scope: { organization: 'other' } })).toMatchObject({
      state: 'rejected',
      message: 'The token sees no repository in the configured scope.',
    });
  });

  test('every candidate denying Actions read is a rejection, not a generic failure', async () => {
    const service = new GithubConnectionService({
      fetch: async (input) =>
        String(input).includes('/actions/workflows')
          ? json({ message: 'Forbidden' }, 403)
          : json([{ full_name: 'octo-org/control' }]),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'rejected',
      message: 'GitHub denied Actions read access for the repositories checked.',
    });
  });

  test('a rate limit beside a denial stays unavailable, never a rejection', async () => {
    const service = new GithubConnectionService({
      fetch: async (input) => {
        const url = String(input);
        if (!url.includes('/actions/workflows'))
          return json([
            { full_name: 'octo-org/first', private: true },
            { full_name: 'octo-org/second', private: true },
          ]);
        return url.includes('octo-org/first')
          ? json({ message: 'Forbidden' }, 403)
          : json({ message: 'slow down' }, 429);
      },
    });
    expect(await service.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
