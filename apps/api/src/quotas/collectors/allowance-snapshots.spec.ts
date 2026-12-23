import { describe, expect, test } from 'bun:test';
import type { ScopeIdentity } from '../../analytics/scope';
import type { CredentialMetadata } from '../../platform/credentials/credential-store';
import { isQuotaUnit, isQuotaWindow, windowKey } from '../../platform/quota/quota-contract';
import type { ProviderCollector } from './allowance';
import { allowanceSnapshots, collectionTargets, platformWindow } from './allowance-snapshots';
import { context7Evidence } from './context7.collector';
import { firecrawlEvidence } from './firecrawl.collector';
import { resendEvidence } from './resend.collector';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const CUTOFF = Date.parse('2026-12-15T04:00:00.000Z');

describe('platformWindow', () => {
  test('a day window that reports only its reset starts one day earlier', () => {
    expect(platformWindow({ kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' })).toEqual({
      kind: 'fixed',
      startsAt: '2026-12-15T00:00:00.000Z',
      endsAt: '2026-12-16T00:00:00.000Z',
    });
  });

  test('a month window starts one calendar month earlier, across a year and short months', () => {
    expect(platformWindow({ kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' })).toMatchObject({
      startsAt: '2026-12-01T00:00:00.000Z',
    });
    expect(platformWindow({ kind: 'month', endsAt: '2026-01-15T08:30:00.000Z' })).toMatchObject({
      startsAt: '2025-12-15T08:30:00.000Z',
    });
    // March 31 has no February 31: the start clamps to the last day of February.
    expect(platformWindow({ kind: 'month', endsAt: '2026-03-31T10:00:00.000Z' })).toMatchObject({
      startsAt: '2026-02-28T10:00:00.000Z',
    });
  });

  test('a week window starts seven days earlier', () => {
    expect(platformWindow({ kind: 'week', endsAt: '2026-12-22T00:00:00.000Z' })).toMatchObject({
      startsAt: '2026-12-15T00:00:00.000Z',
    });
  });

  test('a start the Provider reports is kept, not derived', () => {
    expect(
      platformWindow({
        kind: 'month',
        startsAt: '2026-12-03T00:00:00.000Z',
        endsAt: '2027-01-03T00:00:00.000Z',
      }),
    ).toEqual({
      kind: 'fixed',
      startsAt: '2026-12-03T00:00:00.000Z',
      endsAt: '2027-01-03T00:00:00.000Z',
    });
  });

  test('rolling and lifetime windows map to their platform kinds', () => {
    expect(
      platformWindow({
        kind: 'rolling',
        startsAt: '2026-12-14T00:00:00.000Z',
        endsAt: '2026-12-15T00:00:00.000Z',
        durationMs: 86_400_000,
      }),
    ).toEqual({ kind: 'rolling', durationSeconds: 86_400 });
    expect(platformWindow({ kind: 'lifetime', endsAt: null })).toEqual({ kind: 'lifetime' });
  });

  test('an unreadable or inverted window is an error, not a guess', () => {
    expect(() => platformWindow({ kind: 'day', endsAt: 'soon' })).toThrow('readable end');
    expect(() =>
      platformWindow({
        kind: 'month',
        startsAt: '2027-02-01T00:00:00.000Z',
        endsAt: '2027-01-01T00:00:00.000Z',
      }),
    ).toThrow('usable start');
  });

  test('the same period maps to the same ledger key on every run', () => {
    const window = { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' } as const;
    expect(windowKey(platformWindow(window))).toBe(windowKey(platformWindow({ ...window })));
  });
});

describe('allowanceSnapshots', () => {
  const identity = (provider: ScopeIdentity['provider'], capability: ScopeIdentity['capability']) =>
    ({ provider, capability, account: 'work' }) satisfies ScopeIdentity;

  test('Context7 becomes one request snapshot on the account scope', () => {
    const allowance = context7Evidence(
      {
        plan: 'free',
        usageResetsAt: '2027-01-01T00:00:00.000Z',
        member: { requests: 120, includedInPlan: 1_000 },
      },
      CUTOFF,
    )!;
    const [snapshot, ...rest] = allowanceSnapshots(
      WORKSPACE,
      identity('context7', 'ai'),
      allowance,
    );
    expect(rest).toHaveLength(0);
    expect(snapshot).toMatchObject({
      workspaceId: WORKSPACE,
      scope: 'context7:ai:work',
      metric: 'requests',
      unit: 'requests',
      limit: 1_000,
      used: 120,
      observedAt: '2026-12-15T04:00:00.000Z',
      // Thirty minutes of trust, far before the month ends.
      expiresAt: '2026-12-15T04:30:00.000Z',
      revision: 'collected@2026-12-15T04:00:00.000Z',
    });
    expect(isQuotaWindow(snapshot!.window)).toBe(true);
  });

  test('Resend yields a daily and a monthly snapshot that never share a window', () => {
    const allowance = resendEvidence(
      {
        emails: {
          daily: { limit: 100, used: 7, resets_at: '2026-12-16T00:00:00.000Z' },
          monthly: { limit: 3_000, used: 410, resets_at: '2027-01-01T00:00:00.000Z' },
        },
      },
      CUTOFF,
    )!;
    const snapshots = allowanceSnapshots(WORKSPACE, identity('resend', 'notifications'), allowance);
    expect(snapshots.map((s) => [s.metric, s.unit, s.limit, s.used])).toEqual([
      ['email-daily', 'emails', 100, 7],
      ['email-monthly', 'emails', 3_000, 410],
    ]);
    expect(new Set(snapshots.map((s) => windowKey(s.window))).size).toBe(2);
    // Both rows expire together: one answer proves both windows or neither.
    expect(new Set(snapshots.map((s) => s.expiresAt)).size).toBe(1);
  });

  test('Firecrawl keeps the billing period the Provider reports', () => {
    const allowance = firecrawlEvidence(
      {
        remainingCredits: 250,
        planCredits: 1_000,
        billingPeriodStart: '2026-12-01T00:00:00.000Z',
        billingPeriodEnd: '2027-01-01T00:00:00.000Z',
      },
      CUTOFF,
    )!;
    const [snapshot] = allowanceSnapshots(WORKSPACE, identity('firecrawl', 'search'), allowance);
    expect(snapshot).toMatchObject({ metric: 'credits', unit: 'credits', limit: 1_000, used: 750 });
    expect(snapshot!.window).toEqual({
      kind: 'fixed',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    });
  });

  test('a unit the platform ledger does not know is refused, not stored', () => {
    expect(isQuotaUnit('widgets')).toBe(false);
    expect(() =>
      allowanceSnapshots(WORKSPACE, identity('context7', 'ai'), {
        source: 'https://example.test/usage',
        cutoff: CUTOFF,
        expiresAt: CUTOFF + 60_000,
        metrics: [
          {
            metric: 'widgets',
            unit: 'widgets',
            limit: 10,
            used: 1,
            window: { kind: 'lifetime', endsAt: null },
          },
        ],
      }),
    ).toThrow('unknown unit');
  });
});

describe('collectionTargets', () => {
  const collector = (
    provider: ProviderCollector['provider'],
    capability: ProviderCollector['capability'],
    fields: string[],
    fieldSets?: string[][],
  ): ProviderCollector => ({
    provider,
    capability,
    fields,
    ...(fieldSets ? { fieldSets } : {}),
    collect: async () => undefined,
  });
  const row = (
    provider: string,
    account: string,
    capability: string,
    field: string,
  ): CredentialMetadata => ({
    id: `${provider}-${account}-${capability}-${field}`,
    provider,
    account,
    capability,
    field,
    version: 1,
    keyVersion: 'v1',
    updatedAt: '2026-12-15T00:00:00.000Z',
  });

  test('an Account with every field is a target, with the address of each field', () => {
    const [target, ...rest] = collectionTargets(
      WORKSPACE,
      [row('resend', 'work', 'notifications', 'resendApiKey')],
      [collector('resend', 'notifications', ['resendApiKey'])],
    );
    expect(rest).toHaveLength(0);
    expect(target?.account).toBe('work');
    expect(target?.addresses.resendApiKey).toEqual({
      workspaceId: WORKSPACE,
      provider: 'resend',
      account: 'work',
      capability: 'notifications',
      field: 'resendApiKey',
    });
  });

  test('an Account in an alternative layout is a target when one set is fully present', () => {
    const targets = collectionTargets(
      WORKSPACE,
      [row('upstash', 'work', 'cache', 'upstashConnection')],
      [
        collector(
          'upstash',
          'cache',
          ['upstashEmail', 'upstashApiKey'],
          [['upstashConnection'], ['upstashEmail', 'upstashApiKey']],
        ),
      ],
    );
    expect(targets).toHaveLength(1);
    expect(targets[0]?.addresses.upstashConnection).toEqual({
      workspaceId: WORKSPACE,
      provider: 'upstash',
      account: 'work',
      capability: 'cache',
      field: 'upstashConnection',
    });
  });

  test('an Account missing one of the collector fields is skipped, not failed', () => {
    const targets = collectionTargets(
      WORKSPACE,
      [row('upstash', 'work', 'cache', 'upstashApiKey')],
      [collector('upstash', 'cache', ['upstashEmail', 'upstashApiKey'])],
    );
    expect(targets).toEqual([]);
  });

  test('an Account-level field stored under the shared scope is found', () => {
    const [target] = collectionTargets(
      WORKSPACE,
      [row('firecrawl', 'default', '__shared', 'firecrawlApiKey')],
      [collector('firecrawl', 'search', ['firecrawlApiKey'])],
    );
    expect(target?.addresses.firecrawlApiKey?.capability).toBe('__shared');
  });

  test('the collector own Capability wins over the shared scope', () => {
    const [target] = collectionTargets(
      WORKSPACE,
      [
        row('firecrawl', 'default', '__shared', 'firecrawlApiKey'),
        row('firecrawl', 'default', 'search', 'firecrawlApiKey'),
      ],
      [collector('firecrawl', 'search', ['firecrawlApiKey'])],
    );
    expect(target?.addresses.firecrawlApiKey?.capability).toBe('search');
  });

  test('another Provider rows and another Capability rows are never mixed in', () => {
    const targets = collectionTargets(
      WORKSPACE,
      [
        row('context7', 'default', 'ai', 'context7ApiKey'),
        row('resend', 'default', 'notifications', 'context7ApiKey'),
      ],
      [collector('resend', 'notifications', ['resendApiKey'])],
    );
    expect(targets).toEqual([]);
  });

  test('every Account of a Provider gets its own target, in a stable order', () => {
    const targets = collectionTargets(
      WORKSPACE,
      [
        row('resend', 'zeta', 'notifications', 'resendApiKey'),
        row('resend', 'alpha', 'notifications', 'resendApiKey'),
      ],
      [collector('resend', 'notifications', ['resendApiKey'])],
    );
    expect(targets.map((target) => target.account)).toEqual(['alpha', 'zeta']);
  });
});
