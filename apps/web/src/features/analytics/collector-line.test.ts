import { describe, expect, test } from 'bun:test';
import { collectorFreshness } from './collector-line';

const collector = {
  lastAttemptAt: '2026-12-15T08:55:00.000Z',
  lastSuccessAt: '2026-12-15T08:55:00.000Z',
  lastErrorAt: null,
  lastError: null,
};

describe('collector freshness', () => {
  test('a recent success is not stale', () => {
    const result = collectorFreshness(collector, Date.parse('2026-12-15T09:00:00.000Z'));
    expect(result.stale).toBe(false);
    expect(result.label).toContain('last success');
  });

  test('an old success is stale', () => {
    expect(collectorFreshness(collector, Date.parse('2026-12-15T12:00:00.000Z')).stale).toBe(true);
  });

  test('no collector or no success reads as never', () => {
    expect(collectorFreshness(null).stale).toBe(true);
    expect(collectorFreshness({ ...collector, lastSuccessAt: null }).label).toContain(
      'not succeeded',
    );
  });
});
