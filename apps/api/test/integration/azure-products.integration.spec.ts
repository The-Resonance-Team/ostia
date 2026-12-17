import { describe, expect, test } from 'bun:test';
import { AZURE_FIXTURE } from '@ostia/contracts';
import type { AzureAccountDocument } from '../../src/modules/azure/account';
import { AzureConnectionService } from '../../src/modules/azure/connection-service';
import { AzureActions } from '../../src/modules/azure/products/actions';
import { AzureDetailService } from '../../src/modules/azure/products/detail';
import { AzureInventoryService } from '../../src/modules/azure/products/inventory';
import { azureUpstream, type AzureUpstreamScenario } from '../support/fixtures/azure-upstream';

const document: AzureAccountDocument = {
  account: 'apps',
  clientId: AZURE_FIXTURE.clientId,
  clientSecret: AZURE_FIXTURE.clientSecret,
  scope: { tenantId: AZURE_FIXTURE.tenantId, subscriptionId: AZURE_FIXTURE.subscriptionId },
};

const inventory = (scenario: AzureUpstreamScenario) =>
  new AzureInventoryService({ fetch: azureUpstream(scenario).fetch });

describe('Azure upstream replay', () => {
  test('a healthy answer follows nextLink and filters the list into the services', async () => {
    const upstream = azureUpstream('ok');
    const report = await new AzureInventoryService({ fetch: upstream.fetch }).inventory(document);
    expect(report.pages).toBe(2);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([
      { service: 'compute', state: 'ok' },
      { service: 'ai', state: 'ok' },
    ]);
    expect(report.resources.map(({ name }) => name)).toEqual(['api', 'models', 'web']);
    expect(report.resources.find(({ name }) => name === 'api')?.metadata).toMatchObject({
      'Resource type': 'Microsoft.Web/sites',
      SKU: 'B1',
    });
    expect(upstream.requests[0]).toContain(
      `https://login.microsoftonline.com/${AZURE_FIXTURE.tenantId}/oauth2/token`,
    );
  });

  test('a denied continuation page keeps the first page as partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.resources.map(({ name }) => name)).toEqual(['api', 'models']);
    expect(report.partial).toBe(true);
    expect(report.services.every(({ state }) => state === 'partial')).toBe(true);
    expect(report.warnings[0]).toMatch(/denied/u);
  });

  test('a continuation to another host is refused, not followed', async () => {
    await expect(inventory('foreign-next').inventory(document)).rejects.toMatchObject({
      kind: 'malformed',
    });
  });

  test('a repeated nextLink stops the list and records the warning', async () => {
    const report = await inventory('repeated').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a nextLink/u);
  });

  test('a first page failing is an error with the original classification', async () => {
    for (const scenario of [
      'unauthorized',
      'forbidden',
      'rate-limit',
      'timeout',
      'upstream',
      'malformed',
    ] as const) {
      await expect(inventory(scenario).inventory(document)).rejects.toMatchObject({
        kind: scenario === 'rate-limit' ? 'rate-limited' : scenario,
      });
    }
  });

  test('the OAuth error body never surfaces', async () => {
    try {
      await inventory('unauthorized').inventory(document);
    } catch (error) {
      expect(String(error)).not.toContain('must not surface');
      expect(String(error)).toContain('400');
      return;
    }
    throw new Error('the token exchange should have failed');
  });

  test('one service narrows the same ARM list', async () => {
    const report = await inventory('ok').inventory(document, 'ai');
    expect(report.services.map(({ service }) => service)).toEqual(['ai']);
    expect(report.resources.map(({ name }) => name)).toEqual(['models']);
  });

  test('tag values are never part of the projection', async () => {
    const report = await inventory('ok').inventory(document);
    expect(JSON.stringify(report)).not.toContain('do-not-expose');
    expect(report.resources.find(({ name }) => name === 'api')?.metadata?.['Tag names']).toEqual([
      'secret',
    ]);
  });
});

describe('Azure detail and actions', () => {
  test('a listed resource becomes an available section; an unknown one says so', async () => {
    const detail = new AzureDetailService(
      new AzureInventoryService({ fetch: azureUpstream('ok').fetch }),
    );
    const found = await detail.detail(
      document,
      `subscriptions/${AZURE_FIXTURE.subscriptionId}/x`,
      'compute',
    );
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
    const listed = await detail.detail(
      document,
      `/subscriptions/${AZURE_FIXTURE.subscriptionId}/resourceGroups/apps/providers/Microsoft.Web/sites/api`,
      'compute',
    );
    expect(listed.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new AzureActions();
    for (const action of ['invoke-app', 'invoke-function', 'infer'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown Azure action/u,
    );
  });

  test('verify separates a rejected principal from an unavailable read', async () => {
    expect(
      await new AzureConnectionService({ fetch: azureUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new AzureConnectionService({ fetch: azureUpstream('forbidden').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new AzureConnectionService({ fetch: azureUpstream('rate-limit').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'unavailable' });
  });
});
