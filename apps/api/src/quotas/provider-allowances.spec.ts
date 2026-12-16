import { expect, spyOn, test } from 'bun:test';
import { useTempDataDir } from '../../test/temp-data-dir';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import { ControlRecords } from '../operations/control-records';
import { CollectorRegistry } from './collectors/collector-registry';
import { ProviderAllowances } from './provider-allowances';

test('a Resend measurement is cached and daily and monthly reservations commit together', async () => {
  const sandbox = useTempDataDir();
  const originalFetch = globalThis.fetch;
  const now = Date.now();
  const credentials = {
    accounts: () => ['default', 'alias', 'unverified'],
    isConfigured: (provider: string) => provider === 'resend',
    get: (_provider: string, _capability: string, account: string) => ({
      resendApiKey: account === 'unverified' ? 'different-token' : 'fixture-only',
      resendTo: 'first@example.test,second@example.test',
    }),
  } as unknown as CredentialAdapters;
  const records = new ControlRecords();
  const quota = new ProviderAllowances(records, credentials, new CollectorRegistry());
  const scope = { provider: 'resend', capability: 'notifications', account: 'default' } as const;
  let fetched = 0;
  let nextDay = new Date(now + 1_000).toISOString();
  const time = spyOn(Date, 'now').mockReturnValue(now);
  try {
    globalThis.fetch = Object.assign(
      async (url: string | URL | Request) => {
        expect(String(url)).toBe('https://api.resend.com/usage');
        fetched++;
        return Response.json({
          emails: {
            daily: { used: 98, limit: 100, resets_at: nextDay },
            monthly: {
              used: 2_980,
              limit: 3_000,
              resets_at: new Date(now + 86_400_000).toISOString(),
            },
          },
        });
      },
      { preconnect: originalFetch.preconnect },
    );
    expect(await quota.read(scope)).toBeUndefined();
    await Promise.all([quota.refresh(), quota.refresh()]);
    expect(fetched).toBe(1);
    expect((await quota.read({ ...scope, account: 'alias' }))?.evidence.scope).toBe(
      (await quota.read(scope))?.evidence.scope,
    );
    expect(await quota.read({ ...scope, account: 'unverified' })).toBeUndefined();
    const claims = await Promise.all(
      ['a', 'b', 'c'].map((id) => quota.reserve(scope, id, quota.amounts(scope))),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    await quota.confirm(scope, ['a', 'b', 'c'][claims.indexOf(true)]!);
    expect((await quota.read(scope))?.metrics.map(({ remaining }) => remaining)).toEqual([0, 18]);
    await quota.refresh();
    expect(fetched).toBe(1);
    nextDay = new Date(now + 72_000_000).toISOString();
    time.mockReturnValue(now + 2_000);
    await quota.refresh(true);
    expect((await quota.read(scope))?.metrics.map(({ remaining }) => remaining)).toEqual([2, 18]);
  } finally {
    time.mockRestore();
    globalThis.fetch = originalFetch;
    records.onModuleDestroy();
    sandbox.restore();
  }
});

test('Context7 accounts share an allowance by verified teamspace even with different tokens', async () => {
  const sandbox = useTempDataDir();
  const records = new ControlRecords();
  const accounts = ['default', 'alias', 'work', 'ambiguous'];
  const keys = new Map(accounts.map((account) => [account, `fixture-${account}`]));
  const credentials = {
    accounts: () => accounts,
    isConfigured: (provider: string) => provider === 'context7',
    get: (_provider: string, _capability: string, account: string) => ({
      context7ApiKey: keys.get(account),
    }),
  } as unknown as CredentialAdapters;
  const quota = new ProviderAllowances(records, credentials, new CollectorRegistry());
  const scope = (account: string) => ({ provider: 'context7', capability: 'ai', account }) as const;
  const mockFetch = async (url: string | URL | Request, options?: RequestInit) => {
    const key = new Headers(options?.headers).get('authorization');
    if (String(url).endsWith('/teamspaces')) {
      return Response.json({
        teamspaces: [
          {
            id: key === 'Bearer fixture-work' ? 'team-work' : 'team-personal',
            isPersonal: key !== 'Bearer fixture-ambiguous',
          },
        ],
      });
    }
    return Response.json({
      plan: 'free',
      member: { requests: 999, includedInPlan: 1_000 },
      usageResetsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
  };
  const fetch = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(mockFetch, { preconnect: globalThis.fetch.preconnect }),
  );
  try {
    await quota.refresh();
    expect(await quota.read(scope('ambiguous'))).toBeUndefined();
    expect((await quota.read(scope('default')))?.evidence.scope).toBe(
      (await quota.read(scope('alias')))?.evidence.scope,
    );
    expect(await quota.reserve(scope('default'), 'first', { requests: 1 })).toBe(true);
    expect(await quota.reserve(scope('alias'), 'duplicate-pool', { requests: 1 })).toBe(false);
    expect(await quota.reserve(scope('work'), 'separate-pool', { requests: 1 })).toBe(true);
    keys.set('default', 'fixture-replaced');
    expect(await quota.read(scope('default'))).toBeUndefined();
    await quota.refresh(true, scope('default'));
    expect((await quota.read(scope('default')))?.metrics[0]?.remaining).toBe(0);
  } finally {
    fetch.mockRestore();
    records.onModuleDestroy();
    sandbox.restore();
  }
});
