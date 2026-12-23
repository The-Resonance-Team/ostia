import { describe, expect, test } from 'bun:test';
import {
  FREE_BANDWIDTH_BYTES,
  monthWindow,
  upstashEvidence,
  upstashManagement,
} from './upstash.collector';

const cutoff = Date.parse('2026-12-15T04:00:00.000Z');

describe('monthWindow', () => {
  test('is the UTC calendar month of the cutoff', () => {
    expect(monthWindow(cutoff)).toEqual({
      kind: 'month',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    });
  });
});

describe('upstashManagement', () => {
  test('reads the shared connection document', () => {
    const document = JSON.stringify({ management: { email: 'a@b.test', apiKey: 'doc-key' } });
    expect(upstashManagement({ upstashConnection: document })).toEqual({
      email: 'a@b.test',
      apiKey: 'doc-key',
    });
  });

  test('still reads the Hub-era email and key pair', () => {
    expect(upstashManagement({ upstashEmail: 'a@b.test', upstashApiKey: 'legacy-key' })).toEqual({
      email: 'a@b.test',
      apiKey: 'legacy-key',
    });
  });

  test('an unreadable document is an error, not an empty credential', () => {
    expect(() => upstashManagement({ upstashConnection: '{' })).toThrow('not readable JSON');
    expect(() => upstashManagement({ upstashConnection: '{}' })).toThrow(
      'no management credential',
    );
    expect(() => upstashManagement({ upstashApiKey: 'legacy-key' })).toThrow('incomplete');
  });
});

describe('upstashEvidence', () => {
  test('measures bandwidth across free databases', () => {
    const evidence = upstashEvidence(
      [{ total_monthly_bandwidth: 1_000 }, { total_monthly_bandwidth: 2_000 }],
      cutoff,
    );
    expect(evidence?.metrics).toEqual([
      {
        metric: 'bandwidth',
        unit: 'bytes',
        limit: FREE_BANDWIDTH_BYTES * 2,
        used: 3_000,
        window: monthWindow(cutoff),
      },
    ]);
    expect(evidence?.expiresAt).toBe(cutoff + 30 * 60_000);
  });

  test('rejects an unreadable counter instead of summing the rest', () => {
    expect(() => upstashEvidence([{ total_monthly_bandwidth: -1 }], cutoff)).toThrow(
      'unreadable bandwidth counter',
    );
    expect(() => upstashEvidence([{}], cutoff)).toThrow('unreadable bandwidth counter');
  });

  test('an account with no database has its full free allowance intact', () => {
    expect(upstashEvidence([], cutoff)?.metrics).toEqual([
      {
        metric: 'bandwidth',
        unit: 'bytes',
        limit: FREE_BANDWIDTH_BYTES,
        used: 0,
        window: monthWindow(cutoff),
      },
    ]);
  });
});
