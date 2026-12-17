import { describe, expect, test } from 'bun:test';
import type { UpstashAccountDocument } from '../../src/modules/upstash/connection/account';
import { UpstashConnectionService } from '../../src/modules/upstash/connection/connection-service';
import {
  isUpstashAmbiguousFailure,
  isUpstashPermissionRejection,
  type UpstashApiError,
} from '../../src/modules/upstash/connection/errors';
import { UpstashBandwidthService } from '../../src/modules/upstash/products/bandwidth';
import { UpstashInventoryService } from '../../src/modules/upstash/products/inventory';
import { UpstashRedisActions } from '../../src/modules/upstash/products/redis-actions';
import {
  UPSTASH_FIXTURE,
  upstashUpstream,
  type UpstashUpstreamScenario,
} from '../support/fixtures/upstash-upstream';

function document(overrides: Partial<UpstashAccountDocument> = {}): UpstashAccountDocument {
  return {
    account: 'apps',
    management: { email: UPSTASH_FIXTURE.email, apiKey: UPSTASH_FIXTURE.apiKey },
    data: { endpoint: UPSTASH_FIXTURE.endpoint, token: UPSTASH_FIXTURE.token },
    scope: {},
    ...overrides,
  };
}

const inventory = (scenario: UpstashUpstreamScenario) =>
  new UpstashInventoryService({ fetch: upstashUpstream(scenario) });

const bandwidth = (scenario: UpstashUpstreamScenario, timeoutMs = 1_000) =>
  new UpstashBandwidthService({
    fetch: upstashUpstream(scenario),
    timeoutMs,
    now: () => new Date('2026-12-17T00:00:00Z'),
  });

async function bandwidthFailure(
  scenario: UpstashUpstreamScenario,
  timeoutMs?: number,
): Promise<UpstashApiError> {
  try {
    await bandwidth(scenario, timeoutMs).bandwidth(document());
  } catch (error) {
    return error as UpstashApiError;
  }
  throw new Error('the bandwidth read should have failed');
}

describe('Upstash upstream replay', () => {
  test('a healthy answer lists the Redis database and no warning', async () => {
    const report = await inventory('ok').inventory(document());
    expect(report.partial).toBe(false);
    expect(report.resources.map(({ id }) => id)).toEqual(['db-1']);
    expect(report.warnings).toEqual([]);
  });

  test('a denied Vector list keeps Redis and marks the report partial', async () => {
    const report = await inventory('partial').inventory(document());
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ service }) => service)).toContain('redis');
    expect(report.services.find(({ service }) => service === 'vector')?.state).toBe('unavailable');
  });

  test('401 and 403 are rejections; 429 and a timeout are ambiguous', async () => {
    const unauthorized = await bandwidthFailure('unauthorized');
    expect(unauthorized.kind).toBe('unauthorized');
    expect(isUpstashPermissionRejection(unauthorized)).toBe(true);
    const forbidden = await bandwidthFailure('forbidden');
    expect(forbidden.kind).toBe('forbidden');
    expect(isUpstashPermissionRejection(forbidden)).toBe(true);
    const limited = await bandwidthFailure('rate-limit');
    expect(limited.kind).toBe('rate-limited');
    expect(isUpstashAmbiguousFailure(limited)).toBe(true);
    expect(isUpstashPermissionRejection(limited)).toBe(false);
    const timedOut = await bandwidthFailure('timeout', 10);
    expect(timedOut.kind).toBe('timeout');
    expect(isUpstashAmbiguousFailure(timedOut)).toBe(true);
  });

  test('bandwidth is measured from the provider counter', async () => {
    const report = await bandwidth('ok').bandwidth(document());
    expect(report.measured).toBe(true);
    expect(report.usedBytes).toBe(UPSTASH_FIXTURE.bandwidthBytes);
    expect(report.headroomPercent).toBe(80);
  });

  test('the management and data planes stay separate', async () => {
    const service = new UpstashConnectionService();
    const connected = service.connect(undefined, {
      account: 'apps',
      upstashEmail: UPSTASH_FIXTURE.email,
      upstashApiKey: UPSTASH_FIXTURE.apiKey,
    });
    expect(connected.status.data).toEqual({ configured: false });
    const withData = service.setData(connected.document, {
      account: 'apps',
      redisUrl: `https://${UPSTASH_FIXTURE.endpoint}`,
      redisToken: UPSTASH_FIXTURE.token,
    });
    expect(withData.document.management.apiKey).toBe(UPSTASH_FIXTURE.apiKey);
    const result = await new UpstashRedisActions({ fetch: upstashUpstream('ok') }).act(
      withData.document,
      { action: 'get', key: 'greeting' },
    );
    expect(result.result).toBe('value');
    // The inventory never needs the data token.
    const cleared = service.clearData(withData.document);
    expect((await inventory('ok').inventory(cleared.document)).partial).toBe(false);
  });
});
