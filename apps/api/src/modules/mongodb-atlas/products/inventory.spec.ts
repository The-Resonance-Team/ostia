import { describe, expect, test } from 'bun:test';
import type { AtlasAccountDocument } from '../account';
import { AtlasDetailService } from './detail';
import { AtlasInventoryService } from './inventory';

const document: AtlasAccountDocument = {
  account: 'apps',
  publicKey: 'fixture-public',
  privateKey: 'fixture-private',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * A fake Atlas: it answers the Digest challenge, pages the project list and
 * serves each project's clusters, with one project optionally denied.
 */
function atlasFetch(options: { deniedProject?: string } = {}) {
  const urls: string[] = [];
  const groups = [
    { id: '5e2211c17a3e5a48f5497de3', name: 'app' },
    { id: '5e2211c17a3e5a48f5497de4', name: 'team' },
    { id: '5e2211c17a3e5a48f5497de5', name: 'other' },
  ];
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const authorization = new Headers(init?.headers).get('authorization');
    if (authorization === null)
      return new Response('{}', {
        status: 401,
        headers: { 'www-authenticate': 'Digest realm="MMS Public API", nonce="n1", qop="auth"' },
      });
    const url = new URL(input);
    urls.push(input);
    if (url.pathname.endsWith('/groups')) {
      const pageNum = Number(url.searchParams.get('pageNum'));
      const page = pageNum === 1 ? groups.slice(0, 2) : groups.slice(2);
      return json({ results: page, totalCount: groups.length });
    }
    const match = /\/groups\/([^/]+)\/clusters/u.exec(url.pathname);
    if (match) {
      if (match[1] === options.deniedProject) return json({ error: 403, detail: 'denied' }, 403);
      return json({
        results: [
          {
            id: `cluster-${match[1]}`,
            name: `Cluster-${match[1]}`,
            clusterType: 'REPLICASET',
            stateName: 'IDLE',
          },
        ],
        totalCount: 1,
      });
    }
    return json({ error: 404, detail: 'not found' }, 404);
  };
  return { fetch, urls };
}

describe('AtlasInventoryService', () => {
  test('pages the project list and every project clusters', async () => {
    const atlas = atlasFetch();
    const report = await new AtlasInventoryService({ fetch: atlas.fetch }).inventory(document);
    expect(report.resources.map(({ name }) => name).sort()).toEqual([
      'Cluster-5e2211c17a3e5a48f5497de3',
      'Cluster-5e2211c17a3e5a48f5497de4',
      'Cluster-5e2211c17a3e5a48f5497de5',
    ]);
    expect(report.partial).toBe(false);
    // Two group pages plus one cluster page per project.
    expect(report.pages).toBe(5);
    expect(atlas.urls.filter((url) => url.includes('/groups?'))).toHaveLength(2);
  });

  test('one denied project keeps the others as partial', async () => {
    const atlas = atlasFetch({ deniedProject: '5e2211c17a3e5a48f5497de4' });
    const report = await new AtlasInventoryService({ fetch: atlas.fetch }).inventory(document);
    expect(report.partial).toBe(true);
    expect(report.resources).toHaveLength(2);
    expect(report.projects.find(({ id }) => id === '5e2211c17a3e5a48f5497de4')).toMatchObject({
      state: 'unavailable',
    });
    expect(report.warnings[0]).toMatch(/team/u);
  });

  test('nothing answering is an error, not an empty success', async () => {
    const atlas = atlasFetch({ deniedProject: '5e2211c17a3e5a48f5497de3' });
    const service = new AtlasInventoryService({
      fetch: async (input, init) => {
        const authorization = new Headers(init?.headers).get('authorization');
        if (authorization === null) return atlas.fetch(input, init);
        const url = new URL(input);
        if (url.pathname.endsWith('/groups'))
          return json({
            results: [{ id: '5e2211c17a3e5a48f5497de3', name: 'app' }],
            totalCount: 1,
          });
        return json({ error: 403, detail: 'denied' }, 403);
      },
    });
    await expect(service.inventory(document)).rejects.toThrow(/403/u);
  });

  test('the scope keeps one project', async () => {
    const report = await new AtlasInventoryService({ fetch: atlasFetch().fetch }).inventory({
      ...document,
      scope: { projectId: '5e2211c17a3e5a48f5497de5' },
    });
    expect(report.resources).toHaveLength(1);
    expect(report.projects.map(({ id }) => id)).toEqual(['5e2211c17a3e5a48f5497de5']);
  });

  test('a 401 on the project list is an error', async () => {
    const service = new AtlasInventoryService({
      fetch: async () => json({ error: 401, detail: 'bad key' }, 401),
    });
    await expect(service.inventory(document)).rejects.toThrow(/401/u);
  });
});

describe('AtlasDetailService', () => {
  test('finds a cluster and reports its project and cluster sections', async () => {
    const atlas = atlasFetch();
    const detail = await new AtlasDetailService({ fetch: atlas.fetch }).detail(
      document,
      'cluster-5e2211c17a3e5a48f5497de3',
    );
    expect(detail.name).toBe('Cluster-5e2211c17a3e5a48f5497de3');
    expect(detail.sections.map(({ label, status }) => [label, status])).toEqual([
      ['Project', 'available'],
      ['Cluster', 'available'],
    ]);
  });

  test('an unknown cluster stays unavailable instead of invented', async () => {
    const detail = await new AtlasDetailService({ fetch: atlasFetch().fetch }).detail(
      document,
      'not-a-cluster',
    );
    expect(detail.sections).toMatchObject([
      {
        label: 'Project',
        status: 'unavailable',
        data: 'Cluster not-a-cluster was not found in 2 visible project(s).',
      },
      { label: 'Cluster', status: 'unavailable' },
    ]);
  });
});
