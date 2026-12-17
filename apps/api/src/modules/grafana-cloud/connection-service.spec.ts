import { describe, expect, test } from 'bun:test';
import type { GrafanaCloudAccountDocument } from './account';
import { GrafanaCloudConnectionService } from './connection-service';
import { GrafanaCloudConnectionError } from './errors';

const document: GrafanaCloudAccountDocument = {
  account: 'apps',
  token: 'fixture-grafana-cloud-token',
  scope: { organization: 'fixture-org' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('GrafanaCloudConnectionService', () => {
  test('connect keeps the existing organization when the request omits it', () => {
    const service = new GrafanaCloudConnectionService();
    const result = service.connect(document, {
      account: 'apps',
      grafanaCloudApiToken: 'another-token',
    });
    expect(result.document.scope).toEqual({ organization: 'fixture-org' });
  });

  test('connect requires an organization on the first connect', () => {
    const service = new GrafanaCloudConnectionService();
    expect(() =>
      service.connect(undefined, { account: 'apps', grafanaCloudApiToken: 'another-token' }),
    ).toThrow(GrafanaCloudConnectionError);
  });

  test('the organization is validated before it is stored', () => {
    const service = new GrafanaCloudConnectionService();
    expect(() => service.setScope(document, { organization: 'not an org' })).toThrow(
      GrafanaCloudConnectionError,
    );
    expect(service.setScope(document, { organization: 'acme' }).document.scope).toEqual({
      organization: 'acme',
    });
  });

  test('verify accepts a working token and counts the visible stacks', async () => {
    const service = new GrafanaCloudConnectionService({
      fetch: async () => json({ items: [{ id: 1, slug: 'fixture-org' }] }),
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message:
        'Grafana Cloud accepted the token for organization fixture-org; 1 stack(s) are visible.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
  });

  test('verify calls a 401 a rejection and a 429 unavailable, never the reverse', async () => {
    const unauthorized = new GrafanaCloudConnectionService({
      fetch: async () => json({ message: 'Login Required' }, 401),
    });
    expect(await unauthorized.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new GrafanaCloudConnectionService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
  });

  test('an unknown organization is a rejection, not an outage', async () => {
    const service = new GrafanaCloudConnectionService({
      fetch: async () => json({ message: 'Not found' }, 404),
    });
    expect(await service.verify(document)).toMatchObject({ state: 'rejected' });
  });
});
