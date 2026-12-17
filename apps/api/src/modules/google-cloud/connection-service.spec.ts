import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { GoogleCloudAccountDocument } from './account';
import { GoogleCloudConnectionService } from './connection-service';
import { GoogleCloudConnectionError } from './errors';
import type { GoogleCloudFetch } from './http';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const serviceAccountKey = JSON.stringify({
  client_email: 'fixture@example.test',
  private_key: privateKey,
});

const document: GoogleCloudAccountDocument = {
  account: 'apps',
  serviceAccountKey,
  scope: { projectId: 'fixture-project' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Answers the token exchange, then the asset read. */
function upstream(asset: () => Response): GoogleCloudFetch {
  return async (input) =>
    String(input).startsWith('https://oauth2.googleapis.com')
      ? json({ access_token: 'fixture-token' })
      : asset();
}

describe('GoogleCloudConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new GoogleCloudConnectionService();
    const existing = { ...document, scope: { organizationId: '123456789012' } };
    const result = service.connect(existing, {
      account: 'apps',
      googleCloudServiceAccountKey: serviceAccountKey,
    });
    expect(result.document.scope).toEqual({ organizationId: '123456789012' });
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { organizationId: '123456789012' },
    });
  });

  test('connect refuses a reserved label, a non-JSON key and a missing first scope', () => {
    const service = new GoogleCloudConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'default',
        googleCloudServiceAccountKey: serviceAccountKey,
        scope: { projectId: 'fixture-project' },
      }),
    ).toThrow(GoogleCloudConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        googleCloudServiceAccountKey: 'not json',
        scope: { projectId: 'fixture-project' },
      }),
    ).toThrow(GoogleCloudConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        googleCloudServiceAccountKey: serviceAccountKey,
      }),
    ).toThrow(GoogleCloudConnectionError);
  });

  test('the scope is exactly one of project and organization', () => {
    const service = new GoogleCloudConnectionService();
    expect(() => service.setScope(document, {})).toThrow(GoogleCloudConnectionError);
    expect(() =>
      service.setScope(document, { projectId: 'fixture-project', organizationId: '123456789012' }),
    ).toThrow(GoogleCloudConnectionError);
    expect(() => service.setScope(document, { projectId: 'Bad Project' })).toThrow(
      GoogleCloudConnectionError,
    );
    expect(service.setScope(document, { organizationId: '123456789012' }).document.scope).toEqual({
      organizationId: '123456789012',
    });
  });

  test('verify reads the project parent and accepts a working key', async () => {
    const urls: string[] = [];
    const service = new GoogleCloudConnectionService({
      fetch: async (input) => {
        urls.push(String(input));
        return String(input).startsWith('https://oauth2.googleapis.com')
          ? json({ access_token: 'fixture-token' })
          : json({ assets: [] });
      },
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: 'Google Cloud accepted the service account for projects/fixture-project.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(urls[1]).toBe(
      'https://cloudasset.googleapis.com/v1/projects/fixture-project/assets?pageSize=1',
    );
  });

  test('an organization scope verifies the organization parent', async () => {
    const urls: string[] = [];
    const service = new GoogleCloudConnectionService({
      fetch: async (input) => {
        urls.push(String(input));
        return String(input).startsWith('https://oauth2.googleapis.com')
          ? json({ access_token: 'fixture-token' })
          : json({ assets: [] });
      },
    });
    await service.verify({ ...document, scope: { organizationId: '123456789012' } });
    expect(urls[1]).toBe(
      'https://cloudasset.googleapis.com/v1/organizations/123456789012/assets?pageSize=1',
    );
  });

  test('verify calls a 400 token or 403 asset a rejection and a 429 or timeout unavailable', async () => {
    const tokenRejected = new GoogleCloudConnectionService({
      fetch: async () => json({ error: 'invalid_grant' }, 400),
    });
    expect(await tokenRejected.verify(document)).toMatchObject({ state: 'rejected' });
    const assetRejected = new GoogleCloudConnectionService({
      fetch: upstream(() => json({ error: { message: 'permission denied' } }, 403)),
    });
    expect(await assetRejected.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new GoogleCloudConnectionService({
      fetch: upstream(() => json({ error: { message: 'quota' } }, 429)),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new GoogleCloudConnectionService({
      fetch: async () => {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
