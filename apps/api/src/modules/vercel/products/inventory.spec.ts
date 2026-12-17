import { describe, expect, test } from 'bun:test';
import type { VercelAccountDocument } from '../account';
import { VercelInventoryService } from './inventory';

const document: VercelAccountDocument = {
  account: 'apps',
  token: 'fixture-vercel-token',
  scope: {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('VercelInventoryService', () => {
  test('lists deployments with a Bearer token and follows the pagination cursor', async () => {
    const calls: { url: string; authorization: string | null }[] = [];
    const service = new VercelInventoryService({
      fetch: async (input, init) => {
        const url = String(input);
        calls.push({ url, authorization: new Headers(init?.headers).get('authorization') });
        const until = new URL(url).searchParams.get('until');
        return json(
          until === null
            ? {
                deployments: [
                  { uid: 'dpl_first', name: 'docs' },
                  { uid: 'dpl_second', name: 'web' },
                ],
                pagination: { count: 2, next: 1540095775951, prev: null },
              }
            : {
                deployments: [{ uid: 'dpl_third', name: 'api' }],
                pagination: { count: 1, next: null, prev: 1540095775951 },
              },
        );
      },
    });

    const report = await service.inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual(['dpl_first', 'dpl_second', 'dpl_third']);
    expect(report.partial).toBe(false);
    expect(report.pages).toBe(2);
    expect(calls).toEqual([
      {
        url: 'https://api.vercel.com/v7/deployments?limit=100',
        authorization: 'Bearer fixture-vercel-token',
      },
      {
        url: 'https://api.vercel.com/v7/deployments?limit=100&until=1540095775951',
        authorization: 'Bearer fixture-vercel-token',
      },
    ]);
  });

  test('a duplicate deployment across pages is listed once', async () => {
    const service = new VercelInventoryService({
      fetch: async (input) =>
        new URL(String(input)).searchParams.get('until') === null
          ? json({ deployments: [{ uid: 'dpl_first', name: 'web' }], pagination: { next: 1 } })
          : json({
              deployments: [
                { uid: 'dpl_first', name: 'web' },
                { uid: 'dpl_second', name: 'api' },
              ],
              pagination: { next: null },
            }),
    });
    expect((await service.inventory(document)).resources.map(({ id }) => id)).toEqual([
      'dpl_first',
      'dpl_second',
    ]);
  });
});
