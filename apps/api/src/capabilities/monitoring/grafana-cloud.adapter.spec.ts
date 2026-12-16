import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { GrafanaCloudMonitoringAdapter } from './grafana-cloud.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const GRAFANA_OK = {
  grafanaCloudApiToken: 'fake-grafana-cloud-token',
  grafanaCloudStackId: 'xiro',
};

const STACKS = {
  items: [
    {
      id: 703303,
      orgId: 52992,
      orgSlug: 'xiro',
      orgName: 'xiro',
      type: 'grafana',
      name: 'xiro.grafana.net',
      url: 'https://xiro.grafana.net',
      slug: 'xiro',
      version: 'stable',
      description: '',
      status: 'active',
      regionSlug: 'us',
      plan: 'gcloud',
      planName: 'Grafana Cloud',
    },
    {
      id: 812214,
      orgId: 52992,
      orgSlug: 'xiro',
      orgName: 'xiro',
      type: 'grafana',
      name: 'xiro-metrics.grafana.net',
      url: 'https://xiro-metrics.grafana.net',
      slug: 'xiro-metrics',
      version: 'stable',
      description: '',
      status: 'active',
      regionSlug: 'eu',
      plan: 'gcloud',
      planName: 'Grafana Cloud',
    },
  ],
  orderBy: 'name',
  direction: 'asc',
  total: 2,
  pages: 1,
  pageSize: 1000000,
  page: 1,
};

describe('GrafanaCloudMonitoringAdapter', () => {
  test('lists the organization stacks with a bearer cloud access token', async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const adapter = new GrafanaCloudMonitoringAdapter({
      credentials: credentials(GRAFANA_OK),
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          authorization: new Headers(init?.headers).get('authorization'),
        });
        return json(STACKS);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '703303', kind: 'grafana-stack', name: 'xiro' },
        { id: '812214', kind: 'grafana-stack', name: 'xiro-metrics' },
      ],
      headroom: 'unknown',
    });
    expect(requests).toEqual([
      {
        url: 'https://grafana.com/api/orgs/xiro/instances',
        authorization: 'Bearer fake-grafana-cloud-token',
      },
    ]);
    expect(adapter.provider).toBe('grafana-cloud');
    expect(adapter.capability).toBe('monitoring');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new GrafanaCloudMonitoringAdapter({
      credentials: credentials({ grafanaCloudApiToken: 'fake-grafana-cloud-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /grafana-cloud is not configured for "monitoring": missing grafanaCloudStackId/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new GrafanaCloudMonitoringAdapter({
      credentials: credentials(GRAFANA_OK),
      fetch: async () => json({ code: 'Unauthorized', message: 'Login Required' }, 401),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Grafana Cloud stack list failed with 401 .*: Login Required/,
    );
  });
});
