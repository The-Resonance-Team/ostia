import { describe, expect, test } from 'bun:test';
import {
  LIMITS,
  parseLoadOptions,
  rankBottlenecks,
  summarizeLatencies,
  UsageError,
} from './load-stats.mjs';

describe('parseLoadOptions', () => {
  test('requires a database URL', () => {
    expect(() => parseLoadOptions([], {})).toThrow(UsageError);
  });

  test('defaults to a small bounded run', () => {
    const options = parseLoadOptions(['--database-url', 'postgres://ostia@db.invalid/ostia'], {});
    expect(options).toMatchObject({
      workspaces: 20,
      onboardingConcurrency: 5,
      concurrency: 5,
      durationSeconds: 15,
      contention: 5,
    });
  });

  test('refuses a run above the machine caps', () => {
    expect(() =>
      parseLoadOptions(
        [
          '--database-url',
          'postgres://ostia@db.invalid/ostia',
          '--concurrency',
          String(LIMITS.concurrency + 1),
        ],
        {},
      ),
    ).toThrow(/capped at/);
  });

  test('reads flags and the DATABASE_URL fallback', () => {
    const options = parseLoadOptions(['--workspaces', '7', '--keep-database'], {
      DATABASE_URL: 'postgres://ostia@db.invalid/ostia',
    });
    expect(options.workspaces).toBe(7);
    expect(options.keepDatabase).toBe(true);
  });
});

describe('summarizeLatencies', () => {
  test('an empty sample has null statistics', () => {
    expect(summarizeLatencies([])).toEqual({
      count: 0,
      meanMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
      maxMs: null,
    });
  });

  test('uses nearest-rank percentiles', () => {
    const summary = summarizeLatencies([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(summary).toMatchObject({ count: 10, p50Ms: 5, p95Ms: 10, p99Ms: 10, maxMs: 10 });
  });
});

describe('rankBottlenecks', () => {
  const base = {
    onboarding: { count: 10, p50Ms: 5, p95Ms: 6 },
    contendedOnboarding: { wallMs: 30 },
    requests: {
      errors: 0,
      byEndpoint: {
        '/ready': { count: 10, p95Ms: 40 },
        '/quotas': { count: 10, p95Ms: 12 },
      },
    },
  };

  test('names the slowest endpoint', () => {
    expect(rankBottlenecks(base)[0]).toContain('Slowest endpoint /ready');
  });

  test('reports failed requests', () => {
    const report = { ...base, requests: { ...base.requests, errors: 2 } };
    expect(rankBottlenecks(report).join('\n')).toContain('2 request(s) failed');
  });
});
