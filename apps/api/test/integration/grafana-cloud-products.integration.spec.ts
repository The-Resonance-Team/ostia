import { describe, expect, test } from 'bun:test';
import { GRAFANA_CLOUD_FIXTURE } from '@ostia/contracts';
import type { GrafanaCloudAccountDocument } from '../../src/modules/grafana-cloud/account';
import { GrafanaCloudConnectionService } from '../../src/modules/grafana-cloud/connection-service';
import { GrafanaCloudActions } from '../../src/modules/grafana-cloud/products/actions';
import { GrafanaCloudDetailService } from '../../src/modules/grafana-cloud/products/detail';
import { GrafanaCloudInventoryService } from '../../src/modules/grafana-cloud/products/inventory';
import {
  grafanaCloudUpstream,
  type GrafanaCloudUpstreamScenario,
} from '../support/fixtures/grafana-cloud-upstream';

const document: GrafanaCloudAccountDocument = {
  account: 'apps',
  token: GRAFANA_CLOUD_FIXTURE.apiToken,
  scope: { organization: GRAFANA_CLOUD_FIXTURE.organization },
};

const inventory = (scenario: GrafanaCloudUpstreamScenario) =>
  new GrafanaCloudInventoryService({ fetch: grafanaCloudUpstream(scenario).fetch });

describe('Grafana Cloud upstream replay', () => {
  test('a healthy answer lists the organization stacks with no pageSize parameter', async () => {
    const upstream = grafanaCloudUpstream('ok');
    const report = await new GrafanaCloudInventoryService({ fetch: upstream.fetch }).inventory(
      document,
    );
    expect(report.resources.map(({ id }) => id)).toEqual(['703303', '812214']);
    expect(report.resources[0]).toMatchObject({
      kind: 'grafana-stack',
      name: 'fixture-org',
      consoleUrl: 'https://fixture-org.grafana.net',
      metadata: { Organization: 'fixture-org', Region: 'us', Status: 'active' },
    });
    expect(report.pages).toBe(1);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([{ service: 'stacks', state: 'ok' }]);
    expect(upstream.calls).toEqual(['https://grafana.com/api/orgs/fixture-org/instances']);
    expect(upstream.calls[0]).not.toContain('pageSize');
  });

  test('a failing read is an error with the original classification, never empty', async () => {
    for (const scenario of [
      'unauthorized',
      'forbidden',
      'timeout',
      'rate-limit',
      'upstream',
    ] as const) {
      await expect(inventory(scenario).inventory(document)).rejects.toMatchObject({
        kind: scenario === 'rate-limit' ? 'rate-limited' : scenario,
      });
    }
  });

  test('one service can be read alone', async () => {
    const report = await inventory('ok').inventory(document, 'stacks');
    expect(report.services.map(({ service }) => service)).toEqual(['stacks']);
  });
});

describe('Grafana Cloud detail and actions', () => {
  test('a listed stack becomes an available section; an unknown one says so', async () => {
    const detail = new GrafanaCloudDetailService(
      new GrafanaCloudInventoryService({ fetch: grafanaCloudUpstream('ok').fetch }),
    );
    const found = await detail.detail(document, '703303');
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
    expect(found.consoleUrl).toBe('https://fixture-org.grafana.net');
    const missing = await detail.detail(document, '0');
    expect(missing.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new GrafanaCloudActions();
    for (const action of ['read-metrics', 'read-logs', 'read-traces'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown Grafana Cloud action/u,
    );
  });

  test('verify separates a rejected token from an unavailable read', async () => {
    expect(
      await new GrafanaCloudConnectionService({
        fetch: grafanaCloudUpstream('ok').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new GrafanaCloudConnectionService({
        fetch: grafanaCloudUpstream('forbidden').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new GrafanaCloudConnectionService({
        fetch: grafanaCloudUpstream('rate-limit').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'unavailable' });
  });
});
