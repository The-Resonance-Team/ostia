import { describe, expect, test } from 'bun:test';
import type { CloudflareConnectionStatus } from '@ostia/contracts';
import type { Connection } from '@/features/connections/model';
import {
  cloudflareAccountDetails,
  cloudflareAccountGroups,
  cloudflareConnectionState,
  cloudflarePrimaryCoverage,
  cloudflareReadCoverage,
} from './coverage';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

function status(overrides: Partial<CloudflareConnectionStatus> = {}): CloudflareConnectionStatus {
  return {
    configured: true,
    accountCount: 2,
    accounts: [
      { id: A, account: 'ops', name: 'Main' },
      { id: B, account: 'personal', name: 'Shared' },
    ],
    tokens: [
      {
        id: 'one',
        accountCount: 2,
        accountIds: [A, B],
        primaryAccountId: A,
        discoveryFailed: false,
      },
    ],
    ...overrides,
  };
}

function connection(
  account: string,
  state: 'verified' | 'rejected' | 'unavailable' | 'incomplete',
  configured = true,
): Connection {
  return {
    provider: 'cloudflare',
    account,
    capability: 'storage',
    configured,
    checkSupported: true,
    historyAvailable: true,
    fields: [],
    history: [
      {
        id: account,
        current: true,
        state,
        message: state,
        checkedAt: '2026-12-16T00:00:00.000Z',
      },
    ],
    act: false,
    provisionKinds: [],
  };
}

describe('Cloudflare connection coverage', () => {
  test('binds accounts by Cloudflare Account ID and marks the primary', () => {
    const details = cloudflareAccountDetails(status());
    expect(details.get('ops')).toEqual({ id: A, name: 'Main', primary: true, tokenCount: 1 });
    expect(details.get('personal')).toEqual({
      id: B,
      name: 'Shared',
      primary: false,
      tokenCount: 1,
    });
  });

  test('groups accounts by primary, linked and manual', () => {
    const groups = cloudflareAccountGroups(status(), ['ops', 'personal', 'manual']);
    expect(groups.map(({ title, accounts }) => [title, accounts])).toEqual([
      ['Primary accounts', ['ops']],
      ['Linked accounts', ['personal']],
      ['Manual accounts', ['manual']],
    ]);
  });

  test('a failed refresh is partial, never unauthorized', () => {
    expect(
      cloudflareConnectionState(
        status({
          tokens: [
            {
              id: 'one',
              accountCount: 2,
              accountIds: [A, B],
              primaryAccountId: A,
              discoveryFailed: true,
            },
          ],
        }),
      ),
    ).toMatchObject({ state: 'partial', label: 'Refresh failed; last result kept' });
  });

  test('no discovered account is the only unauthorized state', () => {
    expect(cloudflareConnectionState(undefined).state).toBe('disconnected');
    expect(cloudflareConnectionState(status({ accountCount: 0, accounts: [] }))).toMatchObject({
      state: 'unauthorized',
    });
    expect(cloudflareConnectionState(status()).state).toBe('connected');
  });

  test('a token with several accounts and no primary is partial', () => {
    expect(
      cloudflareConnectionState(
        status({
          tokens: [{ id: 'one', accountCount: 2, accountIds: [A, B], discoveryFailed: false }],
        }),
      ).state,
    ).toBe('partial');
  });

  test('read coverage counts only checkable connections', () => {
    const coverage = cloudflareReadCoverage([
      connection('ops', 'verified'),
      connection('personal', 'rejected'),
      { ...connection('config', 'verified'), checkSupported: false },
    ]);
    expect(coverage).toMatchObject({
      verified: 1,
      total: 2,
      badge: { label: 'Partially verified' },
    });
  });

  test('primary coverage warns when a token has no primary', () => {
    const noPrimary = status({
      tokens: [{ id: 'one', accountCount: 2, accountIds: [A, B], discoveryFailed: false }],
    });
    const primary = cloudflarePrimaryCoverage(noPrimary, [
      connection('ops', 'verified'),
      connection('personal', 'verified'),
    ]);
    expect(primary?.primaryCount).toBe(0);
    expect(primary?.badge.label).toBe('Select primary account');
    expect(primary?.summary).toBe('0/0 primary account service checks verified');
  });
});
