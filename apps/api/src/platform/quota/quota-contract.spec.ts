import { describe, expect, test } from 'bun:test';
import {
  isFresh,
  isQuotaUnit,
  isQuotaWindow,
  remaining,
  sameWindow,
  SNAPSHOT_CLOCK_SKEW_MS,
  windowKey,
  type QuotaSnapshot,
} from './quota-contract';

const NOW = Date.parse('2026-12-16T08:00:00.000Z');

function snapshot(overrides: Partial<QuotaSnapshot> = {}): QuotaSnapshot {
  return {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    scope: 'firecrawl:search:team',
    metric: 'credits',
    unit: 'credits',
    window: {
      kind: 'fixed',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    },
    limit: 100,
    used: 10,
    observedAt: '2026-12-16T07:55:00.000Z',
    expiresAt: '2026-12-16T09:00:00.000Z',
    source: 'collector',
    revision: 'r1',
    ...overrides,
  };
}

describe('quota contract', () => {
  test('normalizes a window into one ledger key', () => {
    expect(
      windowKey({
        kind: 'fixed',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: '2027-01-01T00:00:00Z',
      }),
    ).toBe('fixed:2026-12-01T00:00:00.000Z..2027-01-01T00:00:00.000Z');
    expect(windowKey({ kind: 'rolling', durationSeconds: 3600 })).toBe('rolling:3600');
    expect(windowKey({ kind: 'lifetime' })).toBe('lifetime');
    expect(
      sameWindow(
        { kind: 'rolling', durationSeconds: 60 },
        { kind: 'rolling', durationSeconds: 60 },
      ),
    ).toBe(true);
    expect(
      sameWindow(
        { kind: 'rolling', durationSeconds: 60 },
        { kind: 'rolling', durationSeconds: 3600 },
      ),
    ).toBe(false);
  });

  test('validates units and windows', () => {
    expect(isQuotaUnit('credits')).toBe(true);
    expect(isQuotaUnit('widgets')).toBe(false);
    expect(isQuotaWindow({ kind: 'lifetime' })).toBe(true);
    expect(isQuotaWindow({ kind: 'rolling', durationSeconds: 0 })).toBe(false);
    expect(
      isQuotaWindow({
        kind: 'fixed',
        startsAt: '2027-01-01T00:00:00.000Z',
        endsAt: '2026-12-01T00:00:00.000Z',
      }),
    ).toBe(false);
  });

  test('freshness needs a past observation and a future expiry', () => {
    expect(isFresh(snapshot(), NOW)).toBe(true);
    expect(isFresh(snapshot({ expiresAt: '2026-12-16T07:59:59.000Z' }), NOW)).toBe(false);
    expect(isFresh(snapshot({ observedAt: '2026-12-16T09:00:00.000Z' }), NOW)).toBe(false);
    expect(
      isFresh(
        snapshot({
          observedAt: new Date(NOW + SNAPSHOT_CLOCK_SKEW_MS - 1).toISOString(),
        }),
        NOW,
      ),
    ).toBe(true);
    expect(isFresh(snapshot({ observedAt: 'not-a-date' }), NOW)).toBe(false);
  });

  test('remaining never goes negative', () => {
    expect(remaining(100, 10, 5)).toBe(85);
    expect(remaining(10, 10, 5)).toBe(0);
  });
});
