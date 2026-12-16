import { describe, expect, test } from 'bun:test';
import type { AdapterSurface, QuotaReport } from '@ostia/contracts';
import {
  accountLabel,
  filterQuotaRows,
  historyHref,
  parseQuotaFilters,
  periodLines,
  quotaRows,
  quotaSummary,
} from './model';

function surface(
  overrides: Partial<AdapterSurface> & Pick<AdapterSurface, 'provider' | 'capability'>,
): AdapterSurface {
  return {
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
    ...overrides,
  };
}

function report(
  overrides: Partial<QuotaReport> & Pick<QuotaReport, 'provider' | 'capability'>,
): QuotaReport {
  return {
    account: 'default',
    headroomPercent: 100,
    usage: { limit: 100, used: 0, remaining: 100 },
    headroom: 1,
    unknown: false,
    reason: 'ready',
    configured: true,
    ...overrides,
  };
}

describe('quotaRows', () => {
  test('one row per configured account, including several accounts', () => {
    const rows = quotaRows(
      [
        surface({ provider: 'cloudflare', capability: 'notifications', account: 'default' }),
        surface({ provider: 'cloudflare', capability: 'notifications', account: 'work' }),
      ],
      [
        report({ provider: 'cloudflare', capability: 'notifications' }),
        report({ provider: 'cloudflare', capability: 'notifications', account: 'work' }),
      ],
    );
    expect(rows.map(({ account }) => account)).toEqual(['default', 'work']);
  });

  test('an unconfigured surface is No account, never the implicit default', () => {
    const rows = quotaRows(
      [surface({ provider: 'aws', capability: 'compute', configured: false })],
      [
        report({
          provider: 'aws',
          capability: 'compute',
          headroomPercent: null,
          usage: null,
          headroom: 0,
          unknown: true,
          configured: false,
          reason: 'no-credentials',
        }),
      ],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: 'aws', account: null, state: 'unknown' });
    expect(accountLabel(rows[0]!)).toBe('No account');
    // The reason comes from the API, but no report is attached to a row with no Account.
    expect(rows[0]!.reason).toBe('no-credentials');
    expect(rows[0]!.report).toBeUndefined();
  });

  test('a configured account outranks an unconfigured sibling', () => {
    const rows = quotaRows(
      [
        surface({ provider: 'resend', capability: 'notifications', account: 'default' }),
        surface({
          provider: 'resend',
          capability: 'notifications',
          account: 'work',
          configured: false,
        }),
      ],
      [
        report({ provider: 'resend', capability: 'notifications' }),
        report({
          provider: 'resend',
          capability: 'notifications',
          account: 'work',
          headroomPercent: null,
          unknown: true,
          configured: false,
        }),
      ],
    );
    expect(rows.map(({ account }) => account)).toEqual(['default']);
  });
});

describe('quotaSummary', () => {
  test('counts available, low, exhausted and unknown', () => {
    const rows = quotaRows(
      [
        surface({ provider: 'cloudflare', capability: 'search' }),
        surface({ provider: 'neon', capability: 'database' }),
        surface({ provider: 'vercel', capability: 'compute' }),
        surface({ provider: 'github', capability: 'compute' }),
      ],
      [
        report({ provider: 'cloudflare', capability: 'search', headroomPercent: 80 }),
        report({ provider: 'neon', capability: 'database', headroomPercent: 10 }),
        report({
          provider: 'vercel',
          capability: 'compute',
          headroomPercent: 0,
          unknown: false,
          reason: 'allowance-exhausted',
        }),
        report({
          provider: 'github',
          capability: 'compute',
          headroomPercent: null,
          usage: null,
          headroom: 0,
          unknown: true,
          reason: 'collector-not-run',
        }),
      ],
    );
    expect(quotaSummary(rows)).toEqual({ available: 1, low: 1, exhausted: 1, unknown: 1 });
  });
});

describe('filters', () => {
  const rows = quotaRows(
    [
      surface({ provider: 'cloudflare', capability: 'search' }),
      surface({ provider: 'cloudflare', capability: 'notifications' }),
      surface({ provider: 'neon', capability: 'database' }),
    ],
    [
      report({ provider: 'cloudflare', capability: 'search', headroomPercent: 80 }),
      report({ provider: 'cloudflare', capability: 'notifications', headroomPercent: 5 }),
      report({
        provider: 'neon',
        capability: 'database',
        headroomPercent: null,
        usage: null,
        headroom: 0,
        unknown: true,
        reason: 'collector-error',
      }),
    ],
  );

  test('filters by capability, provider and status together', () => {
    expect(
      filterQuotaRows(rows, { capability: 'all', provider: 'cloudflare', status: 'low' }),
    ).toHaveLength(1);
    expect(
      filterQuotaRows(rows, { capability: 'database', provider: 'all', status: 'unknown' }),
    ).toHaveLength(1);
    expect(
      filterQuotaRows(rows, { capability: 'all', provider: 'all', status: 'all' }),
    ).toHaveLength(3);
  });

  test('reads valid filters from the URL and ignores the rest', () => {
    const params = new URLSearchParams('capability=search&provider=nope&status=low');
    expect(
      parseQuotaFilters(params, {
        providers: ['cloudflare', 'neon'],
        capabilities: ['search', 'database'],
      }),
    ).toEqual({ capability: 'search', provider: 'all', status: 'low' });
  });

  test('an empty URL is every filter', () => {
    expect(parseQuotaFilters(new URLSearchParams(), { providers: [], capabilities: [] })).toEqual({
      capability: 'all',
      provider: 'all',
      status: 'all',
    });
  });
});

describe('row details', () => {
  test('the history link carries provider, account and capability', () => {
    expect(historyHref({ provider: 'cloudflare', account: 'work', capability: 'search' })).toBe(
      '/analytics/history?provider=cloudflare&account=work&capability=search',
    );
    expect(historyHref({ provider: 'aws', account: null, capability: 'compute' })).toBe(
      '/analytics/history?provider=aws&capability=compute',
    );
  });

  test('period lines are the real windows, deduped, with no invented cycle', () => {
    const lines = periodLines(
      report({
        provider: 'resend',
        capability: 'notifications',
        measurement: {
          source: 'provider',
          observedAt: '2026-12-15T08:00:00.000Z',
          expiresAt: '2026-12-15T09:00:00.000Z',
          resetsAt: '2027-01-01T00:00:00.000Z',
          metrics: [
            {
              metric: 'email-daily',
              unit: 'emails',
              limit: 100,
              used: 10,
              remaining: 90,
              selfUsed: 0,
              window: { kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' },
            },
            {
              metric: 'email-monthly',
              unit: 'emails',
              limit: 3000,
              used: 10,
              remaining: 2990,
              selfUsed: 0,
              window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
            },
            {
              metric: 'email-daily-dup',
              unit: 'emails',
              limit: 100,
              used: 10,
              remaining: 90,
              selfUsed: 0,
              window: { kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' },
            },
            {
              metric: 'email-lifetime',
              unit: 'emails',
              limit: 10_000,
              used: 10,
              remaining: 9990,
              selfUsed: 0,
              window: { kind: 'lifetime', endsAt: null },
            },
          ],
        },
      }),
    );
    expect(lines).toEqual([
      { key: 'day:2026-12-16T00:00:00.000Z', label: 'Day', endsAt: '2026-12-16T00:00:00.000Z' },
      { key: 'month:2027-01-01T00:00:00.000Z', label: 'Month', endsAt: '2027-01-01T00:00:00.000Z' },
      { key: 'lifetime:', label: 'Lifetime', endsAt: null },
    ]);
  });

  test('no measurement has no period line', () => {
    expect(periodLines(report({ provider: 'aws', capability: 'compute' }))).toEqual([]);
  });
});
