import { describe, expect, test } from 'bun:test';
import { GOOGLE_CLOUD_FIXTURE } from '@ostia/contracts';
import type { GoogleCloudAccountDocument } from '../../src/modules/google-cloud/account';
import { GoogleCloudConnectionService } from '../../src/modules/google-cloud/connection-service';
import { GoogleCloudActions } from '../../src/modules/google-cloud/products/actions';
import { GoogleCloudDetailService } from '../../src/modules/google-cloud/products/detail';
import { GoogleCloudInventoryService } from '../../src/modules/google-cloud/products/inventory';
import {
  googleCloudServiceAccountKey,
  googleCloudUpstream,
  type GoogleCloudUpstreamScenario,
} from '../support/fixtures/google-cloud-upstream';

const document: GoogleCloudAccountDocument = {
  account: 'apps',
  serviceAccountKey: googleCloudServiceAccountKey(),
  scope: { projectId: GOOGLE_CLOUD_FIXTURE.projectId },
};

const inventory = (scenario: GoogleCloudUpstreamScenario) =>
  new GoogleCloudInventoryService({ fetch: googleCloudUpstream(scenario).fetch });

describe('Google Cloud upstream replay', () => {
  test('a healthy answer lists every service and follows pageToken', async () => {
    const upstream = googleCloudUpstream('ok');
    const report = await new GoogleCloudInventoryService({ fetch: upstream.fetch }).inventory(
      document,
    );
    expect(report.services.every(({ state }) => state === 'ok')).toBe(true);
    expect(report.services).toHaveLength(6);
    // Six services, plus the second storage page.
    expect(report.pages).toBe(7);
    expect(report.partial).toBe(false);
    expect(upstream.requests.some((request) => request.includes('pageToken=storage-2'))).toBe(true);
    const storage = report.resources.find(({ service }) => service === 'storage');
    expect(storage?.metadata).toMatchObject({
      Project: GOOGLE_CLOUD_FIXTURE.projectId,
      'Storage class': 'STANDARD',
    });
  });

  test('an organization scope asks the organization asset parent', async () => {
    const upstream = googleCloudUpstream('ok');
    await new GoogleCloudInventoryService({ fetch: upstream.fetch }).inventory({
      ...document,
      scope: { organizationId: GOOGLE_CLOUD_FIXTURE.organizationId },
    });
    expect(
      upstream.requests
        .filter((request) => request.includes('cloudasset'))
        .every((request) => request.includes('/organizations/123456789012/assets')),
    ).toBe(true);
  });

  test('a denied later page keeps its first page and marks only that service partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.services.find(({ service }) => service === 'compute')).toMatchObject({
      state: 'partial',
    });
    expect(report.services.find(({ service }) => service === 'storage')).toMatchObject({
      state: 'ok',
    });
    expect(report.warnings[0]).toMatch(/compute/u);
  });

  test('a repeated pageToken stops the stream and records the warning', async () => {
    const report = await inventory('repeated').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a pageToken/u);
  });

  test('every service failing is an error with the original classification', async () => {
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

  test('the asset projection never exposes raw resource data', async () => {
    const report = await inventory('ok').inventory(document);
    expect(JSON.stringify(report)).not.toContain('do-not-expose');
  });

  test('one service can be read alone', async () => {
    const report = await inventory('ok').inventory(document, 'queue');
    expect(report.services.map(({ service }) => service)).toEqual(['queue']);
    expect(report.resources.every(({ service }) => service === 'queue')).toBe(true);
  });
});

describe('Google Cloud detail and actions', () => {
  test('a listed asset becomes an available section; an unknown one says so', async () => {
    const detail = new GoogleCloudDetailService(
      new GoogleCloudInventoryService({ fetch: googleCloudUpstream('ok').fetch }),
    );
    const report = await new GoogleCloudInventoryService({
      fetch: googleCloudUpstream('ok').fetch,
    }).inventory(document, 'storage');
    const id = report.resources[0]?.id ?? '';
    const found = await detail.detail(document, id, 'storage');
    expect(found.sections[0]).toMatchObject({ label: 'Asset', status: 'available' });
    const missing = await detail.detail(document, '//missing', 'storage');
    expect(missing.sections[0]).toMatchObject({ label: 'Asset', status: 'unavailable' });
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new GoogleCloudActions();
    for (const action of [
      'invoke-service',
      'run-job',
      'invoke-function',
      'publish-message',
    ] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown Google Cloud action/u,
    );
  });

  test('verify separates a rejected key from an unavailable read', async () => {
    expect(
      await new GoogleCloudConnectionService({
        fetch: googleCloudUpstream('ok').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new GoogleCloudConnectionService({
        fetch: googleCloudUpstream('forbidden').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new GoogleCloudConnectionService({
        fetch: googleCloudUpstream('rate-limit').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'unavailable' });
  });
});
