import { describe, expect, test } from 'bun:test';
import { UpstashConnectionService } from './connection-service';

const ENDPOINT = 'us1-merry-cat-32748.upstash.io';
const TOKEN = 'data-token-fixture';
const API_KEY = 'api-key-fixture';

const service = () => new UpstashConnectionService({ now: () => new Date('2026-12-17T00:00:00Z') });

const request = {
  account: 'apps',
  upstashEmail: 'operator@example.test',
  upstashApiKey: API_KEY,
};

describe('Upstash connection service', () => {
  test('connect keeps the management key and an optional data plane apart', () => {
    const first = service().connect(undefined, request);
    expect(first.status.management).toEqual({
      configured: true,
      email: 'operator@example.test',
    });
    expect(first.status.data).toEqual({ configured: false });
    const second = service().connect(first.document, {
      ...request,
      redisUrl: `https://${ENDPOINT}`,
      redisToken: TOKEN,
    });
    expect(second.status.data).toEqual({ configured: true, endpoint: ENDPOINT });
    expect(second.document.management.apiKey).toBe(API_KEY);
    expect(JSON.stringify(second.status)).not.toContain(API_KEY);
    expect(JSON.stringify(second.status)).not.toContain(TOKEN);
  });

  test('a reconnect without data keeps the stored data credentials', () => {
    const connected = service().connect(undefined, {
      ...request,
      redisUrl: ENDPOINT,
      redisToken: TOKEN,
    });
    const again = service().connect(connected.document, request);
    expect(again.document.data?.endpoint).toBe(ENDPOINT);
    expect(again.document.data?.token).toBe(TOKEN);
  });

  test('setData replaces the data plane only and clearData keeps management', () => {
    const connected = service().connect(undefined, request);
    const withData = service().setData(connected.document, {
      account: 'apps',
      redisUrl: ENDPOINT,
      redisToken: TOKEN,
    });
    expect(withData.document.management).toEqual(connected.document.management);
    expect(withData.status.data.configured).toBe(true);
    const cleared = service().clearData(withData.document);
    expect(cleared.document.data).toBeUndefined();
    expect(cleared.document.management.apiKey).toBe(API_KEY);
    expect(cleared.status.data).toEqual({ configured: false });
  });

  test('scope narrows the Account and is summarized', () => {
    const connected = service().connect(undefined, request);
    const scoped = service().setScope(connected.document, { databaseId: 'db_1' });
    expect(scoped.status.scope).toEqual({ databaseId: 'db_1' });
  });

  test('the report is timestamped and never carries a secret', () => {
    const document = service().connect(undefined, {
      ...request,
      redisUrl: ENDPOINT,
      redisToken: TOKEN,
    }).document;
    const report = service().report([document]);
    expect(report.checkedAt).toBe('2026-12-17T00:00:00.000Z');
    expect(JSON.stringify(report)).not.toContain(TOKEN);
    expect(JSON.stringify(report)).not.toContain(API_KEY);
  });
});
