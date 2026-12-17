import { describe, expect, test } from 'bun:test';
import type { UpstashAccountDocument } from '../connection/account';
import type { UpstashFetch } from '../connection/http';
import { FREE_BANDWIDTH_BYTES, UpstashBandwidthService, monthWindow } from './bandwidth';

const NOW = new Date('2026-12-17T08:00:00Z');

const document = (overrides: Partial<UpstashAccountDocument> = {}): UpstashAccountDocument => ({
  account: 'apps',
  management: { email: 'operator@example.test', apiKey: 'api-key-fixture' },
  scope: {},
  ...overrides,
});

type Database = { database_id: string; database_name: string; type: string; region: string };

const databases: Database[] = [
  { database_id: 'db-1', database_name: 'one', type: 'free', region: 'us-east-1' },
  { database_id: 'db-2', database_name: 'two', type: 'free', region: 'eu-west-1' },
  { database_id: 'db-3', database_name: 'paid', type: 'payg', region: 'us-east-1' },
];

function routed(stats: Record<string, number | null>, rows = databases): UpstashFetch {
  return async (input) => {
    const url = new URL(input);
    if (url.pathname === '/v2/redis/databases') return new Response(JSON.stringify(rows));
    const match = /\/v2\/redis\/stats\/(.+)$/u.exec(url.pathname);
    if (match) {
      const value = stats[decodeURIComponent(match[1]!)];
      if (value === null || value === undefined)
        return new Response(JSON.stringify({ error: 'unreadable' }), { status: 500 });
      return new Response(JSON.stringify({ total_monthly_bandwidth: value }));
    }
    return new Response('{}', { status: 404 });
  };
}

const service = (fetch: UpstashFetch) => new UpstashBandwidthService({ fetch, now: () => NOW });

describe('Upstash bandwidth', () => {
  test('sums every free database counter and reports its headroom', async () => {
    const report = await service(
      routed({ 'db-1': 1 * 1000 ** 3, 'db-2': 2 * 1000 ** 3 }),
    ).bandwidth(document());
    expect(report.measured).toBe(true);
    expect(report.usedBytes).toBe(3 * 1000 ** 3);
    expect(report.limitBytes).toBe(FREE_BANDWIDTH_BYTES * 2);
    expect(report.headroomPercent).toBe(85);
    expect(report.databases.map(({ databaseId }) => databaseId)).toEqual(['db-1', 'db-2']);
    expect(report.window).toEqual(monthWindow(NOW.getTime()));
  });

  test('an unreadable counter is unmeasured, never zero', async () => {
    const report = await service(routed({ 'db-1': 1 * 1000 ** 3, 'db-2': null })).bandwidth(
      document(),
    );
    expect(report.measured).toBe(false);
    expect(report.usedBytes).toBeNull();
    expect(report.limitBytes).toBeNull();
    expect(report.headroomPercent).toBeNull();
    expect(report.reason).toMatch(/unverified/u);
  });

  test('a counter the answer omits is unmeasured, never zero', async () => {
    const fetch: UpstashFetch = async (input) => {
      const url = new URL(input);
      if (url.pathname === '/v2/redis/databases') return new Response(JSON.stringify(databases));
      if (url.pathname.startsWith('/v2/redis/stats/'))
        return new Response(JSON.stringify({ redis_monthly_bandwidth: 1 }));
      return new Response('{}', { status: 404 });
    };
    const report = await service(fetch).bandwidth(document());
    expect(report.measured).toBe(false);
    expect(report.usedBytes).toBeNull();
    expect(report.limitBytes).toBeNull();
    expect(report.headroomPercent).toBeNull();
    expect(report.reason).toMatch(/unverified/u);
  });

  test('a paid-only account has no verified free allowance', async () => {
    const report = await service(
      routed(
        {},
        databases.filter(({ type }) => type !== 'free'),
      ),
    ).bandwidth(document());
    expect(report.measured).toBe(false);
    expect(report.reason).toMatch(/No free Redis database/u);
  });

  test('an account with no database has consumed nothing: one allowance intact', async () => {
    const report = await service(routed({}, [])).bandwidth(document());
    expect(report.measured).toBe(true);
    expect(report.usedBytes).toBe(0);
    expect(report.limitBytes).toBe(FREE_BANDWIDTH_BYTES);
    expect(report.headroomPercent).toBe(100);
  });

  test('scope narrows the counters to one database', async () => {
    const report = await service(
      routed({ 'db-1': 1 * 1000 ** 3, 'db-2': 2 * 1000 ** 3 }),
    ).bandwidth(document({ scope: { databaseId: 'db-2' } }));
    expect(report.databases.map(({ databaseId }) => databaseId)).toEqual(['db-2']);
    expect(report.usedBytes).toBe(2 * 1000 ** 3);
  });
});
