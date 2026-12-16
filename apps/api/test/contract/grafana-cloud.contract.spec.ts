import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GrafanaCloudMonitoringAdapter } from '../../src/capabilities/monitoring/grafana-cloud.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeGrafanaCloud } from '../support/fakes/grafana-cloud';

// Two accounts of one Provider: each token/org pair must see only its own stacks.
const credentials = tableCredentials({
  default: { grafanaCloudApiToken: 'token-default', grafanaCloudStackId: 'xiro' },
  work: { grafanaCloudApiToken: 'token-work', grafanaCloudStackId: 'acme' },
});

describe('Grafana Cloud contract (inventory, two accounts)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeGrafanaCloud());
  });

  afterAll(() => {
    fake.stop();
  });

  const adapter = () => new GrafanaCloudMonitoringAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s sees its own stacks', async (account) => {
    const report = await adapter().inventory(account);
    expect(report.headroom).toBe('unknown');
    const names = report.resources.map((resource) => resource.name);
    if (account === 'default') {
      expect(names).toEqual(['xiro', 'xiro-metrics']);
    } else {
      expect(names).toEqual(['acme-prod']);
    }
    expect(report.resources.every((resource) => resource.kind === 'grafana-stack')).toBe(true);
  });

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({
      default: { grafanaCloudApiToken: 'nope', grafanaCloudStackId: 'xiro' },
    });
    const wrong = new GrafanaCloudMonitoringAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(wrong.inventory()).rejects.toThrow(/401/u);
  });

  test("a token cannot read another organization's stacks", async () => {
    const crossed = tableCredentials({
      default: { grafanaCloudApiToken: 'token-default', grafanaCloudStackId: 'acme' },
    });
    const wrong = new GrafanaCloudMonitoringAdapter({ credentials: crossed, fetch: fake.fetch });
    await expect(wrong.inventory()).rejects.toThrow(/403/u);
  });

  test('the adapter sends no pageSize parameter (the real endpoint answers 409)', async () => {
    const before = fake.requests.length;
    await adapter().inventory('default');
    const [request] = fake.requests.slice(before);
    expect(request?.path).toBe('/api/orgs/xiro/instances');
  });
});
