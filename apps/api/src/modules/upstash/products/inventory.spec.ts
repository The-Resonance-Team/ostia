import { describe, expect, test } from 'bun:test';
import type { UpstashAccountDocument } from '../connection/account';
import type { UpstashFetch } from '../connection/http';
import { UpstashInventoryService } from './inventory';

const document = (overrides: Partial<UpstashAccountDocument> = {}): UpstashAccountDocument => ({
  account: 'apps',
  management: { email: 'operator@example.test', apiKey: 'api-key-fixture' },
  scope: {},
  ...overrides,
});

const fetchImpl: UpstashFetch = async (input) => {
  const path = new URL(input).pathname;
  if (path === '/v2/redis/databases')
    return new Response(
      JSON.stringify([
        {
          database_id: 'db-1',
          database_name: 'one',
          type: 'free',
          region: 'us-east-1',
          state: 'active',
        },
        {
          database_id: 'db-2',
          database_name: 'two',
          type: 'free',
          region: 'eu-west-1',
          state: 'active',
        },
      ]),
    );
  if (path === '/v2/qstash/users')
    return new Response(
      JSON.stringify([{ id: 'qstash-1', customer_id: 'customer', state: 'active' }]),
    );
  if (path === '/v2/vector/index')
    return new Response(JSON.stringify({ error: 'denied' }), { status: 403 });
  return new Response('{}', { status: 404 });
};

describe('Upstash inventory', () => {
  test('a denied product keeps the other products and marks the report partial', async () => {
    const report = await new UpstashInventoryService({ fetch: fetchImpl }).inventory(document());
    expect(report.partial).toBe(true);
    expect(report.resources.filter(({ service }) => service === 'redis')).toHaveLength(2);
    expect(report.resources.filter(({ service }) => service === 'qstash')).toHaveLength(1);
    expect(report.resources.filter(({ service }) => service === 'vector')).toHaveLength(0);
    expect(report.services.find(({ service }) => service === 'vector')?.state).toBe('unavailable');
    expect(report.warnings[0]).toMatch(/Could not read Upstash vector/u);
  });

  test('a malformed product answer is unavailable, not a crashed report', async () => {
    const malformed: UpstashFetch = async (input) => {
      const path = new URL(input).pathname;
      if (path === '/v2/redis/databases')
        return new Response(
          JSON.stringify([{ database_id: 'db-1', database_name: 'one', type: 'free' }]),
        );
      if (path === '/v2/qstash/users')
        return new Response(JSON.stringify({ error: 'shape changed' }));
      if (path === '/v2/vector/index') return new Response(JSON.stringify([]));
      return new Response('{}', { status: 404 });
    };
    const report = await new UpstashInventoryService({ fetch: malformed }).inventory(document());
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ service }) => service)).toEqual(['redis']);
    expect(report.services.find(({ service }) => service === 'qstash')?.state).toBe('unavailable');
    expect(report.warnings[0]).toMatch(/Could not read Upstash qstash/u);
  });

  test('region scope keeps only databases proven to be in that region', async () => {
    const regional: UpstashFetch = async (input) => {
      const path = new URL(input).pathname;
      if (path === '/v2/redis/databases')
        return new Response(
          JSON.stringify([
            { database_id: 'east', database_name: 'east', type: 'free', region: 'us-east-1' },
            { database_id: 'west', database_name: 'west', type: 'free', region: 'eu-west-1' },
            { database_id: 'unknown', database_name: 'unknown', type: 'free' },
          ]),
        );
      if (path === '/v2/qstash/users') return new Response(JSON.stringify([]));
      if (path === '/v2/vector/index') return new Response(JSON.stringify([]));
      return new Response('{}', { status: 404 });
    };
    const report = await new UpstashInventoryService({ fetch: regional }).inventory(
      document({ scope: { region: 'us-east-1' } }),
    );
    expect(
      report.resources.filter(({ service }) => service === 'redis').map(({ id }) => id),
    ).toEqual(['east']);
  });

  test('scope narrows the Redis resources', async () => {
    const report = await new UpstashInventoryService({ fetch: fetchImpl }).inventory(
      document({ scope: { databaseId: 'db-2' } }),
    );
    expect(
      report.resources.filter(({ service }) => service === 'redis').map(({ id }) => id),
    ).toEqual(['db-2']);
  });
});
