import { describe, expect, test } from 'bun:test';
import type { NeonAccountDocument } from '../account';
import { NeonDetailService } from './detail';
import { NeonInventoryService } from './inventory';

const document: NeonAccountDocument = { account: 'apps', apiKey: 'napi_fixture_key', scope: {} };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const project = (id: string, org = 'org-a') => ({
  id,
  name: id,
  region_id: 'aws-us-east-2',
  platform_id: 'aws',
  pg_version: 17,
  org_id: org,
});

describe('NeonInventoryService', () => {
  test('follows the cursor with limit 400 and stops on the last page', async () => {
    const urls: string[] = [];
    const service = new NeonInventoryService({
      fetch: async (input) => {
        urls.push(String(input));
        const cursor = new URL(String(input)).searchParams.get('cursor');
        return cursor === null
          ? json({ projects: [project('p1')], pagination: { cursor: 'next-1' } })
          : json({ projects: [project('p2')], pagination: {} });
      },
    });
    const report = await service.inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual(['p1', 'p2']);
    expect(report.pages).toBe(2);
    expect(report.partial).toBe(false);
    expect(urls).toEqual([
      'https://console.neon.tech/api/v2/projects?limit=400',
      'https://console.neon.tech/api/v2/projects?limit=400&cursor=next-1',
    ]);
  });

  test('a repeated cursor stops and marks the list incomplete', async () => {
    const service = new NeonInventoryService({
      fetch: async () => json({ projects: [project('p1')], pagination: { cursor: 'same' } }),
    });
    const report = await service.inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual(['p1']);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a cursor/u);
  });

  test('a later page failure keeps the first page as partial', async () => {
    let calls = 0;
    const service = new NeonInventoryService({
      fetch: async () => {
        calls += 1;
        return calls === 1
          ? json({ projects: [project('p1')], pagination: { cursor: 'next-1' } })
          : json({ message: 'rate limited' }, 429);
      },
    });
    const report = await service.inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual(['p1']);
    expect(report.partial).toBe(true);
    expect(report.services[0]).toMatchObject({ service: 'database', state: 'partial' });
    expect(report.warnings[0]).toMatch(/rate limited/u);
  });

  test('a first page failure is an error, not an empty success', async () => {
    const service = new NeonInventoryService({
      fetch: async () => json({ message: 'invalid api key' }, 401),
    });
    await expect(service.inventory(document)).rejects.toThrow(/401/u);
  });

  test('the scope filters projects by project and organization', async () => {
    const service = new NeonInventoryService({
      fetch: async () =>
        json({
          projects: [project('p1', 'org-a'), project('p2', 'org-a'), project('p3', 'org-b')],
        }),
    });
    expect(
      (await service.inventory({ ...document, scope: { projectId: 'p2' } })).resources.map(
        ({ id }) => id,
      ),
    ).toEqual(['p2']);
    expect(
      (await service.inventory({ ...document, scope: { organizationId: 'org-b' } })).resources.map(
        ({ id }) => id,
      ),
    ).toEqual(['p3']);
  });
});

describe('NeonDetailService', () => {
  test('reads the project and its branches as separate sections', async () => {
    const detail = await new NeonDetailService({
      fetch: async (input) =>
        String(input).endsWith('/branches')
          ? json({ branches: [{ id: 'br-1', name: 'main', primary: true }] })
          : json({ id: 'p1', name: 'app', region_id: 'aws-us-east-2' }),
    }).detail(document, 'p1');
    expect(detail.name).toBe('app');
    expect(detail.sections.map(({ label, status }) => [label, status])).toEqual([
      ['Project', 'available'],
      ['Branches', 'available'],
    ]);
  });

  test('a denied branch read keeps the project section', async () => {
    const detail = await new NeonDetailService({
      fetch: async (input) =>
        String(input).endsWith('/branches')
          ? json({ message: 'forbidden' }, 403)
          : json({ id: 'p1', name: 'app' }),
    }).detail(document, 'p1');
    expect(detail.sections).toMatchObject([
      { label: 'Project', status: 'available' },
      { label: 'Branches', status: 'unavailable' },
    ]);
  });
});
