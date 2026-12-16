import { describe, expect, test } from 'bun:test';
import type { CredentialVerificationHistory, FlowDefinition } from '@ostia/contracts';
import type { Connection, ConnectionDirectory } from '../../model';
import { filterQuery, filterRows, parseFilters } from './filters';
import { actionFor, connectBanner, serviceRows, type ServiceRow } from './model';
import { connectionGroupStatus, connectionReason } from '@/lib/connection-status';

type History = CredentialVerificationHistory['history'][number];

function history(state: History['state'], current = true): History {
  return {
    id: `${state}-${current}`,
    current,
    state,
    checkedAt: '2026-12-15T08:00:00.000Z',
    message: `${state} message`,
  };
}

function connection(overrides: Partial<Connection> & Pick<Connection, 'capability'>): Connection {
  return {
    provider: 'cloudflare',
    account: 'default',
    configured: false,
    checkSupported: true,
    historyAvailable: true,
    history: [],
    fields: [],
    act: false,
    provisionKinds: [],
    ...overrides,
  };
}

function flow(
  overrides: Partial<FlowDefinition> & Pick<FlowDefinition, 'id' | 'label' | 'capability'>,
): FlowDefinition {
  return {
    provider: 'cloudflare',
    status: 'enabled',
    issuer: 'provider',
    credential: 'direct',
    input: [],
    permissions: [],
    paths: {},
    ...overrides,
  };
}

function directory(connections: Connection[]): ConnectionDirectory {
  return {
    accounts: [],
    providers: [...new Set(connections.map(({ provider }) => provider))],
    connections,
    verificationUnavailable: false,
  };
}

const r2 = flow({
  id: 'cloudflare.r2.single-native',
  label: 'Cloudflare R2 · Native',
  capability: 'storage',
  permissions: ['read-objects', 'provider-object-read-write'],
});

describe('serviceRows', () => {
  test('an unconfigured sibling does not replace the verified account badge', () => {
    const verified = connection({
      capability: 'storage',
      configured: true,
      history: [history('verified')],
    });
    const unconfigured = connection({ capability: 'search' });
    expect(connectionGroupStatus([verified, unconfigured])?.label).toBe('Verified');
    const changed = connection({
      capability: 'search',
      configured: true,
      history: [history('verified', false)],
    });
    expect(connectionGroupStatus([verified, changed])?.label).toBe('Partially verified');
    expect(connectionReason(changed)).toContain('credentials changed');
  });
  test('a service with no configured account needs setup', () => {
    const [row] = serviceRows(directory([connection({ capability: 'storage' })]), [r2]);
    expect(row!.status).toBe('incomplete');
    expect(row!.reason).toBe('Missing required credential fields');
    expect(row!.ready).toBe(0);
    expect(actionFor(row!.status)).toBe('connect');
  });

  test('a rejected access check reports the recorded reason and is not ready', () => {
    const [row] = serviceRows(
      directory([
        connection({
          capability: 'storage',
          configured: true,
          history: [history('rejected')],
        }),
      ]),
      [r2],
    );
    expect(row!.status).toBe('rejected');
    expect(row!.reason).toBe('rejected message');
    expect(row!.ready).toBe(0);
    expect(actionFor(row!.status)).toBe('fix');
  });

  test('a verified account is ready and opens inventory', () => {
    const [row] = serviceRows(
      directory([
        connection({ capability: 'storage', configured: true, history: [history('verified')] }),
      ]),
      [r2],
    );
    expect(row!.status).toBe('verified');
    expect(row!.ready).toBe(1);
    expect(actionFor(row!.status)).toBe('open');
  });

  test('one service with several providers is one row', () => {
    const rows = serviceRows(
      directory([
        connection({ capability: 'storage', provider: 'cloudflare' }),
        connection({ capability: 'storage', provider: 'supabase', account: 'personal' }),
        connection({ capability: 'database', provider: 'supabase', account: 'personal' }),
      ]),
      [],
    );
    expect(rows).toHaveLength(2);
    const storage = rows.find(({ capability }) => capability === 'storage')!;
    expect(storage.connections).toHaveLength(2);
    expect(storage.accounts).toEqual(['default', 'personal']);
  });

  test('several accounts aggregate to the best status and count what is ready', () => {
    const [row] = serviceRows(
      directory([
        connection({
          capability: 'storage',
          account: 'default',
          configured: true,
          history: [history('rejected')],
        }),
        connection({
          capability: 'storage',
          account: 'personal',
          configured: true,
          history: [history('verified')],
        }),
        connection({ capability: 'storage', account: 'spare' }),
      ]),
      [r2],
    );
    expect(row!.status).toBe('verified');
    expect(row!.ready).toBe(1);
    expect(row!.reason).toBe('1 of 3 connections verified');
    expect(row!.configuredAccounts).toEqual(['default', 'personal']);
    expect(row!.connections.map(({ status }) => status)).toEqual([
      'rejected',
      'verified',
      'incomplete',
    ]);
  });

  test('configuration-only accounts do not contribute to the verified count', () => {
    const configurationOnly = connection({
      capability: 'notifications',
      configured: true,
      checkSupported: false,
    });
    const anotherAccount = { ...configurationOnly, account: 'personal' };
    const [configured] = serviceRows(directory([configurationOnly, anotherAccount]), []);
    expect(configured!.reason).toBe('No remote access check');

    const verifiedAccount = {
      ...anotherAccount,
      checkSupported: true,
      history: [history('verified')],
    };
    const [mixed] = serviceRows(directory([configurationOnly, verifiedAccount]), []);
    expect(mixed!.reason).toBe('1 of 2 connections verified');
  });

  test('a rejected account outranks an unconfigured one', () => {
    const [row] = serviceRows(
      directory([
        connection({
          capability: 'storage',
          account: 'default',
          configured: true,
          history: [history('rejected')],
        }),
        connection({ capability: 'storage', account: 'personal' }),
      ]),
      [r2],
    );
    expect(row!.status).toBe('rejected');
    expect(row!.reason).toBe('rejected message');
  });

  test('operations come from the registered adapter depths', () => {
    const [row] = serviceRows(
      directory([
        connection({
          capability: 'storage',
          act: true,
          provisionKinds: [{ kind: 'r2-bucket', inventoryKind: 'bucket' }],
        }),
      ]),
      [],
    );
    expect(row!.operations).toEqual(['inventory', 'act', 'provision']);
  });
});

describe('filters', () => {
  const rows: ServiceRow[] = serviceRows(
    directory([
      connection({ capability: 'storage', provider: 'cloudflare' }),
      connection({ capability: 'storage', provider: 'supabase', account: 'personal' }),
      connection({
        capability: 'database',
        provider: 'cloudflare',
        configured: true,
        history: [history('verified')],
      }),
    ]),
    [],
  );

  test('the URL keeps every choice and drops defaults', () => {
    const filters = parseFilters(
      new URLSearchParams('capability=storage&operation=act&status=incomplete&q=r2'),
    );
    expect(filters).toMatchObject({
      q: 'r2',
      capability: 'storage',
      operation: 'act',
      status: 'incomplete',
    });
    expect(filterQuery(filters)).toEqual({
      q: 'r2',
      category: null,
      capability: 'storage',
      operation: 'act',
      status: 'incomplete',
    });
    expect(parseFilters(new URLSearchParams('category=nope&status=nope'))).toEqual({
      q: '',
      category: 'all',
      capability: 'all',
      operation: 'all',
      status: 'all',
    });
  });

  test('each filter narrows the rows and search reads product and account names', () => {
    const all = parseFilters(new URLSearchParams());
    expect(filterRows(rows, all)).toHaveLength(2);
    expect(filterRows(rows, { ...all, capability: 'storage' })).toHaveLength(1);
    expect(filterRows(rows, { ...all, category: 'data' })).toHaveLength(2);
    expect(filterRows(rows, { ...all, status: 'verified' })).toHaveLength(1);
    expect(filterRows(rows, { ...all, operation: 'act' })).toHaveLength(0);
    expect(filterRows(rows, { ...all, q: 'r2' })).toHaveLength(1);
    expect(filterRows(rows, { ...all, q: 'personal' })).toHaveLength(1);
    expect(filterRows(rows, { ...all, q: 'qqq' })).toHaveLength(0);
  });
});

describe('connectBanner', () => {
  test('offers the provider with the most services and hides once it has an account', () => {
    const surface = (provider: 'cloudflare' | 'supabase', capability: 'storage' | 'database') =>
      connection({ provider, capability });
    const rows = serviceRows(
      directory([
        surface('cloudflare', 'storage'),
        surface('cloudflare', 'database'),
        surface('supabase', 'storage'),
      ]),
      [],
    );
    expect(connectBanner(rows)).toEqual({
      provider: 'cloudflare',
      services: ['database', 'storage'],
    });
    expect(connectBanner(rows, 'supabase')).toEqual({
      provider: 'supabase',
      services: ['storage'],
    });
    const connected = serviceRows(
      directory([
        connection({
          capability: 'storage',
          provider: 'cloudflare',
          configured: true,
          history: [history('verified')],
        }),
      ]),
      [],
    );
    expect(connectBanner(connected)).toBeUndefined();
  });

  test('never names a provider the directory does not report', () => {
    const rows = serviceRows(
      directory([connection({ capability: 'storage', provider: 'neon' })]),
      [],
    );
    expect(connectBanner(rows)?.provider).toBe('neon');
    expect(connectBanner(rows, 'cloudflare')).toBeUndefined();
  });
});
