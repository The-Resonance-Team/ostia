import type { GrafanaCloudFetch } from '../../../src/modules/grafana-cloud/http';

/** The Grafana Cloud scenarios the integration suite replays. */
export type GrafanaCloudUpstreamScenario =
  'ok' | 'unauthorized' | 'forbidden' | 'rate-limit' | 'timeout' | 'upstream';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const STACKS = {
  items: [
    {
      id: 703303,
      slug: 'fixture-org',
      name: 'fixture-org.grafana.net',
      orgSlug: 'fixture-org',
      status: 'active',
      url: 'https://fixture-org.grafana.net',
      regionSlug: 'us',
    },
    {
      id: 812214,
      slug: 'fixture-org-metrics',
      name: 'fixture-org-metrics.grafana.net',
      orgSlug: 'fixture-org',
      status: 'active',
      url: 'https://fixture-org-metrics.grafana.net',
      regionSlug: 'eu',
    },
  ],
  total: 2,
  pages: 1,
  pageSize: 1000000,
  page: 1,
};

/** A stand-in for `GET /orgs/{org}/instances`, recording every URL asked. */
export function grafanaCloudUpstream(scenario: GrafanaCloudUpstreamScenario = 'ok') {
  const calls: string[] = [];
  const fetch: GrafanaCloudFetch = async (input) => {
    calls.push(String(input));
    if (scenario === 'unauthorized') return json({ message: 'Login Required' }, 401);
    if (scenario === 'forbidden') return json({ message: 'Forbidden' }, 403);
    if (scenario === 'rate-limit') return json({ message: 'Too many requests' }, 429);
    if (scenario === 'upstream') return json({ message: 'Bad gateway' }, 502);
    if (scenario === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    return json(STACKS);
  };
  return { calls, fetch };
}
