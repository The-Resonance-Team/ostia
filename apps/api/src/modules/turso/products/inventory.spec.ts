import { describe, expect, test } from 'bun:test';
import type { TursoAccountDocument } from '../account';
import { TursoDetailService } from './detail';
import { TursoInventoryService } from './inventory';

const document: TursoAccountDocument = {
  account: 'apps',
  apiToken: 'turso_fixture_platform_token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const organizations = [
  { name: 'personal', slug: 'xiro', type: 'personal' },
  { name: 'team', slug: 'hub', type: 'team' },
];

const database = (name: string) => ({
  Name: name,
  DbId: `db-x-${name}`,
  Hostname: `${name}-x.turso.io`,
  group: 'default',
  primaryRegion: 'aws-us-east-1',
});

function upstream(overrides: { usage?: Response; hubDatabases?: Response } = {}) {
  return async (input: string): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/v1/organizations')) return json(organizations);
    if (url.includes('/hub/databases'))
      return overrides.hubDatabases ?? json({ databases: [database('control')] });
    if (url.includes('/xiro/databases')) return json({ databases: [database('app')] });
    if (url.includes('/usage'))
      return overrides.usage ?? json({ organization: { usage: { databases: 500 } } });
    return json({ error: 'not found' }, 404);
  };
}

describe('TursoInventoryService', () => {
  test('lists every organization database with real headroom', async () => {
    const report = await new TursoInventoryService({ fetch: upstream() }).inventory(document);
    expect(report.resources.map(({ name }) => name).sort()).toEqual(['app', 'control']);
    // 1 of 500 databases used in each organization → 99% left.
    expect(report.headroomPercent).toBe(99);
    expect(report.partial).toBe(false);
    expect(report.organizations.map(({ slug }) => slug)).toEqual(['xiro', 'hub']);
  });

  test('a forbidden usage read leaves headroom unknown, never zero', async () => {
    const report = await new TursoInventoryService({
      fetch: upstream({ usage: json({ error: 'forbidden' }, 403) }),
    }).inventory(document);
    expect(report.resources).toHaveLength(2);
    expect(report.headroomPercent).toBeNull();
    expect(report.organizations.every(({ headroomPercent }) => headroomPercent === null)).toBe(
      true,
    );
    expect(report.partial).toBe(false);
  });

  test('one denied organization keeps the other as partial', async () => {
    const report = await new TursoInventoryService({
      fetch: upstream({ hubDatabases: json({ error: 'forbidden' }, 403) }),
    }).inventory(document);
    expect(report.resources.map(({ name }) => name)).toEqual(['app']);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/hub/u);
  });

  test('no organization answering is an error, not an empty success', async () => {
    const service = new TursoInventoryService({
      fetch: async (input) =>
        String(input).endsWith('/v1/organizations')
          ? json([organizations[0]])
          : json({ error: 'unauthorized' }, 401),
    });
    await expect(service.inventory(document)).rejects.toThrow(/401/u);
  });

  test('401 on the organization list is an error', async () => {
    const service = new TursoInventoryService({
      fetch: async () => json({ error: 'unauthorized' }, 401),
    });
    await expect(service.inventory(document)).rejects.toThrow(/401/u);
  });

  test('a group scope narrows the resources but not the measured headroom', async () => {
    const fetch = async (input: string): Promise<Response> => {
      const url = String(input);
      if (url.endsWith('/v1/organizations')) return json([{ name: 'personal', slug: 'xiro' }]);
      if (url.endsWith('/databases'))
        return json({
          databases: [
            { ...database('a'), group: 'g1' },
            { ...database('b'), group: 'g2' },
            { ...database('c'), group: 'g2' },
          ],
        });
      if (url.endsWith('/usage')) return json({ organization: { usage: { databases: 100 } } });
      return json({ error: 'not found' }, 404);
    };
    const report = await new TursoInventoryService({ fetch }).inventory({
      ...document,
      scope: { group: 'g1' },
    });
    expect(report.resources.map(({ name }) => name)).toEqual(['a']);
    // 3 databases are really used of 100 allowed → 97% left, not 99%.
    expect(report.headroomPercent).toBe(97);
  });

  test('the scope narrows organizations and groups', async () => {
    const service = new TursoInventoryService({ fetch: upstream() });
    const orgScoped = await service.inventory({
      ...document,
      scope: { organizationSlug: 'hub' },
    });
    expect(orgScoped.resources.map(({ name }) => name)).toEqual(['control']);
    const groupScoped = await service.inventory({ ...document, scope: { group: 'other' } });
    expect(groupScoped.resources).toEqual([]);
  });
});

describe('TursoDetailService', () => {
  test('locates a database across organizations and reads its usage', async () => {
    const detail = await new TursoDetailService({ fetch: upstream() }).detail(document, 'db-x-app');
    expect(detail.name).toBe('app');
    expect(detail.sections.map(({ label, status }) => [label, status])).toEqual([
      ['Database', 'available'],
      ['Usage', 'available'],
    ]);
  });

  test('a forbidden usage keeps the database section', async () => {
    const detail = await new TursoDetailService({
      fetch: upstream({ usage: json({ error: 'forbidden' }, 403) }),
    }).detail(document, 'db-x-app');
    expect(detail.sections).toMatchObject([
      { label: 'Database', status: 'available' },
      { label: 'Usage', status: 'unavailable' },
    ]);
  });

  test('a group scope hides a database of another group', async () => {
    const detail = await new TursoDetailService({ fetch: upstream() }).detail(
      { ...document, scope: { group: 'other' } },
      'db-x-app',
    );
    expect(detail.sections[0]).toMatchObject({ label: 'Database', status: 'unavailable' });
  });

  test('an unknown database is unavailable, not invented', async () => {
    const detail = await new TursoDetailService({ fetch: upstream() }).detail(document, 'nope');
    expect(detail.sections[0]).toMatchObject({ label: 'Database', status: 'unavailable' });
  });
});
