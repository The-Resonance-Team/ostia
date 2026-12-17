import { describe, expect, test } from 'bun:test';
import { AZURE_FIXTURE } from '@ostia/contracts';
import type { AzureAccountDocument } from './account';
import { AzureConnectionService } from './connection-service';
import { AzureConnectionError } from './errors';

const document: AzureAccountDocument = {
  account: 'apps',
  clientId: AZURE_FIXTURE.clientId,
  clientSecret: AZURE_FIXTURE.clientSecret,
  scope: { tenantId: AZURE_FIXTURE.tenantId, subscriptionId: AZURE_FIXTURE.subscriptionId },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AzureConnectionService', () => {
  test('connect keeps the existing scope when the request omits it', () => {
    const service = new AzureConnectionService();
    const result = service.connect(document, {
      account: 'apps',
      azureClientId: AZURE_FIXTURE.clientId,
      azureClientSecret: 'fixture-azure-next-secret',
    });
    expect(result.document.scope).toEqual(document.scope);
    expect(result.status).toEqual({ account: 'apps', configured: true, scope: document.scope });
  });

  test('connect refuses a reserved label, a non-GUID client id and a missing first scope', () => {
    const service = new AzureConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'default',
        azureClientId: AZURE_FIXTURE.clientId,
        azureClientSecret: AZURE_FIXTURE.clientSecret,
        scope: document.scope,
      }),
    ).toThrow(AzureConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        azureClientId: 'not-a-guid',
        azureClientSecret: AZURE_FIXTURE.clientSecret,
        scope: document.scope,
      }),
    ).toThrow(AzureConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        azureClientId: AZURE_FIXTURE.clientId,
        azureClientSecret: AZURE_FIXTURE.clientSecret,
      }),
    ).toThrow(AzureConnectionError);
  });

  test('the tenant/subscription scope is validated before it is stored', () => {
    const service = new AzureConnectionService();
    expect(() =>
      service.setScope(document, {
        tenantId: AZURE_FIXTURE.tenantId,
        subscriptionId: 'not-a-guid',
      }),
    ).toThrow(AzureConnectionError);
    const next = service.setScope(document, {
      tenantId: 'contoso.example',
      subscriptionId: AZURE_FIXTURE.subscriptionId,
    });
    expect(next.document.scope).toEqual({
      tenantId: 'contoso.example',
      subscriptionId: AZURE_FIXTURE.subscriptionId,
    });
  });

  test('verify acquires the tenant token and reads one bounded ARM page', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const service = new AzureConnectionService({
      fetch: async (input, init) => {
        calls.push({ url: String(input), body: init?.body });
        return String(input).startsWith('https://login.microsoftonline.com')
          ? json({ access_token: 'fixture-token' })
          : json({ value: [] });
      },
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: `Azure accepted the service principal for subscription ${AZURE_FIXTURE.subscriptionId}.`,
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(calls[0]?.url).toBe(
      `https://login.microsoftonline.com/${AZURE_FIXTURE.tenantId}/oauth2/token`,
    );
    expect(calls[0]?.body).toBeInstanceOf(URLSearchParams);
    expect(calls[1]?.url).toContain(
      `/subscriptions/${AZURE_FIXTURE.subscriptionId}/resources?api-version=2021-04-01&%24top=1`,
    );
  });

  test('verify calls 400/401/403 a rejection and 429/timeout unavailable, never the reverse', async () => {
    const tokenRejected = new AzureConnectionService({
      fetch: async () =>
        json({ error: 'invalid_client', error_description: 'must not surface' }, 400),
    });
    const rejected = await tokenRejected.verify(document);
    expect(rejected).toMatchObject({ state: 'rejected' });
    expect(rejected.message).not.toContain('must not surface');
    const armRejected = new AzureConnectionService({
      fetch: async (input) =>
        String(input).startsWith('https://login.microsoftonline.com')
          ? json({ access_token: 'fixture-token' })
          : json({ error: { code: 'AuthorizationFailed', message: 'denied' } }, 403),
    });
    expect(await armRejected.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new AzureConnectionService({
      fetch: async (input) =>
        String(input).startsWith('https://login.microsoftonline.com')
          ? json({ access_token: 'fixture-token' })
          : json({ error: { code: 'TooManyRequests' } }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
    const timedOut = new AzureConnectionService({
      fetch: async () => {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
