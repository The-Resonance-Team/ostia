import { describe, expect, test } from 'bun:test';
import type { SupabaseAccountDocument } from '../account';
import { SupabaseInventoryService } from './inventory';

const document: SupabaseAccountDocument = {
  account: 'apps',
  accessToken: 'sbp_fixture_access_token',
  scope: { projectRef: 'abcdefghijklmnopqrst' },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const projects = [
  { id: 'deprecated', ref: 'abcdefghijklmnopqrst', name: 'app', organization_slug: 'xiro' },
  { id: 'deprecated-2', ref: 'zyxwvutsrqponmlkjihg', name: 'other', organization_slug: 'team' },
];

function upstream(overrides: { buckets?: Response; functions?: Response } = {}) {
  return async (input: string): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/v1/projects')) return json(projects);
    if (url.endsWith('/storage/buckets'))
      return overrides.buckets ?? json([{ id: 'avatars', name: 'avatars', public: true }]);
    if (url.endsWith('/functions'))
      return overrides.functions ?? json([{ id: 'fn-1', slug: 'hello-world', status: 'ACTIVE' }]);
    return json({ message: 'not found' }, 404);
  };
}

describe('SupabaseInventoryService', () => {
  test('lists the project, its buckets and its functions', async () => {
    const report = await new SupabaseInventoryService({ fetch: upstream() }).inventory(document);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([
      { service: 'database', state: 'ok' },
      { service: 'storage', state: 'ok' },
      { service: 'compute', state: 'ok' },
    ]);
    expect(report.resources.map(({ kind }) => kind)).toEqual([
      'supabase-project',
      'storage-bucket',
      'edge-function',
    ]);
  });

  test('a denied storage surface keeps the functions and marks the report partial', async () => {
    const report = await new SupabaseInventoryService({
      fetch: upstream({ buckets: json({ message: 'Forbidden' }, 403) }),
    }).inventory(document);
    expect(report.partial).toBe(true);
    expect(report.services.find(({ service }) => service === 'storage')?.state).toBe('unavailable');
    expect(report.resources.map(({ kind }) => kind)).toContain('edge-function');
    expect(report.warnings[0]).toMatch(/Could not read Supabase storage/u);
  });

  test('a project the token cannot see is a 403, not an empty list', async () => {
    const service = new SupabaseInventoryService({
      fetch: async () => json([projects[1]]),
    });
    await expect(service.inventory(document)).rejects.toThrow(/not visible/u);
  });

  test('the organization scope filters the project list', async () => {
    const service = new SupabaseInventoryService({
      fetch: async (input) => (String(input).endsWith('/v1/projects') ? json(projects) : json([])),
    });
    await expect(
      service.inventory({ ...document, scope: { ...document.scope, organizationSlug: 'team' } }),
    ).rejects.toThrow(/not visible/u);
  });

  test('a rate limit is not reported as partial inventory', async () => {
    const service = new SupabaseInventoryService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    await expect(service.inventory(document)).rejects.toThrow(/429/u);
  });
});
