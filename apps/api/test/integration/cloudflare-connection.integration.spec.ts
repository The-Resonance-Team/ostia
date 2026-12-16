import { afterEach, describe, expect, test } from 'bun:test';
import { serveFake, type FakeServer } from '../support/fake-server';
import {
  FIXTURE_ACCOUNT_A,
  FIXTURE_ACCOUNT_B,
  FIXTURE_TOKEN_1,
  FIXTURE_TOKEN_2,
  FIXTURE_TOKEN_ID_1,
  cloudflareConnectionFixture,
  type CloudflareFixtureOptions,
} from '../support/fakes/cloudflare-connection';
import {
  CloudflareConnectionService,
  EMPTY_CLOUDFLARE_CONNECTION,
  discoverCloudflareAccounts,
  isCloudflareAmbiguousFailure,
  isCloudflarePermissionRejection,
  summarizeCloudflareServiceReads,
  type CloudflareApiError,
} from '../../src/modules/cloudflare/connection';

const servers: FakeServer[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

function start(options: CloudflareFixtureOptions = {}) {
  const server = serveFake(cloudflareConnectionFixture(options));
  servers.push(server);
  return {
    options,
    server,
    baseUrl: `${server.origin}/client/v4`,
    service: (timeoutMs = 1_000) =>
      new CloudflareConnectionService({
        fetch: server.fetch,
        baseUrl: `${server.origin}/client/v4`,
        timeoutMs,
      }),
  };
}

function failure(error: unknown): CloudflareApiError {
  expect(error).toBeInstanceOf(Error);
  return error as CloudflareApiError;
}

describe('Cloudflare discovery over an HTTP handler', () => {
  test('lists every account across pages and normalizes Account IDs', async () => {
    const { server, baseUrl } = start({ pageSize: 1 });
    const accounts = await discoverCloudflareAccounts(FIXTURE_TOKEN_1, {
      fetch: server.fetch,
      baseUrl,
    });
    expect(accounts.map(({ id }) => id)).toEqual([FIXTURE_ACCOUNT_A, FIXTURE_ACCOUNT_B]);
    expect(accounts.map(({ name }) => name)).toEqual(['Primary Cloud', 'Shared Cloud']);
  });

  test('a 401 is an explicit permission rejection, never an ambiguous failure', async () => {
    const { server, baseUrl } = start({ scenario: 'unauthorized' });
    try {
      await discoverCloudflareAccounts(FIXTURE_TOKEN_1, { fetch: server.fetch, baseUrl });
    } catch (error) {
      expect(failure(error).kind).toBe('unauthorized');
      expect(isCloudflarePermissionRejection(error)).toBe(true);
      expect(isCloudflareAmbiguousFailure(error)).toBe(false);
      return;
    }
    throw new Error('discovery should have failed');
  });

  test('a 403 is an explicit permission rejection', async () => {
    const { server, baseUrl } = start({ scenario: 'forbidden' });
    const error = await discoverCloudflareAccounts(FIXTURE_TOKEN_1, {
      fetch: server.fetch,
      baseUrl,
    }).catch((caught: unknown) => caught);
    expect(failure(error).kind).toBe('forbidden');
    expect(isCloudflarePermissionRejection(error)).toBe(true);
  });

  test('a rate limit is ambiguous, not a permission rejection', async () => {
    const { server, baseUrl } = start({ scenario: 'rate-limit' });
    const error = await discoverCloudflareAccounts(FIXTURE_TOKEN_1, {
      fetch: server.fetch,
      baseUrl,
    }).catch((caught: unknown) => caught);
    expect(failure(error).kind).toBe('rate-limited');
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
    expect(isCloudflarePermissionRejection(error)).toBe(false);
  });

  test('a timeout is ambiguous, not a permission rejection', async () => {
    const { server, baseUrl } = start({ scenario: 'timeout', delayMs: 500 });
    const error = await discoverCloudflareAccounts(FIXTURE_TOKEN_1, {
      fetch: server.fetch,
      baseUrl,
      timeoutMs: 25,
    }).catch((caught: unknown) => caught);
    expect(failure(error).kind).toBe('timeout');
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
    expect(isCloudflarePermissionRejection(error)).toBe(false);
  });

  test('a malformed body is ambiguous, not a permission rejection', async () => {
    const { server, baseUrl } = start({ scenario: 'malformed' });
    const error = await discoverCloudflareAccounts(FIXTURE_TOKEN_1, {
      fetch: server.fetch,
      baseUrl,
    }).catch((caught: unknown) => caught);
    expect(failure(error).kind).toBe('malformed');
    expect(isCloudflareAmbiguousFailure(error)).toBe(true);
    expect(isCloudflarePermissionRejection(error)).toBe(false);
  });
});

describe('Cloudflare connection layer', () => {
  test('two tokens seeing one account overlap by Account ID, one binding per ID', async () => {
    const { service } = start();
    const first = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, { token: FIXTURE_TOKEN_1 });
    const second = await service().connect(first.connection, { token: FIXTURE_TOKEN_2 });
    const overlap = service().overlap(second.connection);
    expect(overlap.get(FIXTURE_ACCOUNT_A)).toHaveLength(2);
    expect(overlap.get(FIXTURE_ACCOUNT_B)).toHaveLength(1);
    expect(second.connection.accounts.filter(({ id }) => id === FIXTURE_ACCOUNT_A)).toHaveLength(1);
    expect(second.status.accountCount).toBe(2);
    expect(second.status.tokens.map(({ accountCount }) => accountCount)).toEqual([2, 1]);
  });

  test('primary is per token and must be an account that token discovered', async () => {
    const { service } = start();
    const first = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, { token: FIXTURE_TOKEN_1 });
    const connection = (await service().connect(first.connection, { token: FIXTURE_TOKEN_2 }))
      .connection;
    const [one, two] = connection.tokens;
    const result = service().setPrimary(connection, one!.id, FIXTURE_ACCOUNT_B);
    expect(result.status.tokens.find(({ id }) => id === one!.id)?.primaryAccountId).toBe(
      FIXTURE_ACCOUNT_B,
    );
    expect(result.status.tokens.find(({ id }) => id === two!.id)?.primaryAccountId).toBe(
      FIXTURE_ACCOUNT_A,
    );
    expect(() => service().setPrimary(connection, two!.id, FIXTURE_ACCOUNT_B)).toThrow(
      'Select an account discovered by this token.',
    );
    expect(() => service().setPrimary(connection, 'missing', FIXTURE_ACCOUNT_B)).toThrow(
      'Choose a saved Cloudflare token.',
    );
  });

  test('a refresh request with no token re-discovers the saved tokens', async () => {
    const { service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    const refreshed = await service().connect(connected.connection, {});
    expect(refreshed.status.accountCount).toBe(2);
    expect(refreshed.status.tokens[0]?.discoveryFailed).toBe(false);
    expect(refreshed.status.refreshError).toBeUndefined();
  });

  test('a failed refresh keeps the last good accounts, names and permissions', async () => {
    const { options, service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    options.scenario = 'unauthorized';
    const refreshed = await service().refresh(connected.connection);
    expect(refreshed.status.accountCount).toBe(2);
    expect(refreshed.status.tokens[0]).toMatchObject({ accountCount: 2, discoveryFailed: true });
    expect(refreshed.connection.tokens[0]?.accounts).toEqual([
      FIXTURE_ACCOUNT_A,
      FIXTURE_ACCOUNT_B,
    ]);
    expect(refreshed.connection.tokens[0]?.accountNames).toEqual({
      [FIXTURE_ACCOUNT_A]: 'Primary Cloud',
      [FIXTURE_ACCOUNT_B]: 'Shared Cloud',
    });
    expect(refreshed.status.refreshError).toContain('The previous result is kept');
    options.scenario = 'success';
    const recovered = await service().refresh(refreshed.connection);
    expect(recovered.status.tokens[0]?.discoveryFailed).toBe(false);
  });

  test('a refresh that is rate limited is ambiguous and still keeps the result', async () => {
    const { options, service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    options.scenario = 'rate-limit';
    const refreshed = await service().refresh(connected.connection);
    expect(refreshed.status.accountCount).toBe(2);
    expect(refreshed.status.refreshError).toContain('rate limited');
  });

  test('permission inspection separates verified, partial and rejected tokens', async () => {
    const { service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    const access = await service().inspectAccess(connected.connection);
    expect(access).toContainEqual(
      expect.objectContaining({
        accountId: FIXTURE_ACCOUNT_A,
        state: 'verified',
        permissionGroups: 4,
      }),
    );
    expect(access).toContainEqual(
      expect.objectContaining({
        accountId: FIXTURE_ACCOUNT_B,
        state: 'verified',
        permissionGroups: 2,
      }),
    );
  });

  test('an account with no granted permission group is partial', async () => {
    const { service } = start({
      tokens: [
        {
          value: FIXTURE_TOKEN_1,
          id: FIXTURE_TOKEN_ID_1,
          accounts: [FIXTURE_ACCOUNT_A, FIXTURE_ACCOUNT_B],
          permissions: { [FIXTURE_ACCOUNT_A]: 0, [FIXTURE_ACCOUNT_B]: 2 },
        },
      ],
    });
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    const access = await service().inspectAccess(connected.connection);
    expect(access).toContainEqual(
      expect.objectContaining({
        accountId: FIXTURE_ACCOUNT_A,
        state: 'partial',
        permissionGroups: 0,
      }),
    );
  });

  test('a rejected inspection is unauthorized; a rate limit is ambiguous', async () => {
    const { options, service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    options.scenario = 'forbidden';
    const denied = await service().inspectAccess(connected.connection);
    expect(denied.every(({ state }) => state === 'unauthorized')).toBe(true);
    options.scenario = 'rate-limit';
    const unclear = await service().inspectAccess(connected.connection);
    expect(unclear.every(({ state }) => state === 'ambiguous')).toBe(true);
    options.scenario = 'success';
  });

  test('service reads are verified per account and summarize as a whole', async () => {
    const { service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    const checks = await service().checkServices(connected.connection);
    const summary = summarizeCloudflareServiceReads(checks);
    expect(summary.state).toBe('verified');
    expect(summary.verified).toBeGreaterThan(0);
    expect([
      ...new Set(
        checks.filter(({ state }) => state === 'unsupported').map(({ capability }) => capability),
      ),
    ]).toEqual(['notifications', 'monitoring']);
    expect(checks.every(({ state }) => state !== 'ambiguous')).toBe(true);
  });

  test('a denied service read is unauthorized; an unclear one is ambiguous', async () => {
    const { options, service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    options.scenario = 'forbidden';
    const denied = await service().checkServices(connected.connection);
    expect(denied.filter(({ state }) => state === 'unauthorized').length).toBeGreaterThan(0);
    expect(denied.some(({ state }) => state === 'ambiguous')).toBe(false);
    options.scenario = 'rate-limit';
    const unclear = await service().checkServices(connected.connection);
    expect(unclear.some(({ state }) => state === 'ambiguous')).toBe(true);
    expect(unclear.some(({ state }) => state === 'unauthorized')).toBe(false);
  });

  test('the saved document round-trips without exposing token values in status', async () => {
    const { service } = start();
    const connected = await service().connect(EMPTY_CLOUDFLARE_CONNECTION, {
      token: FIXTURE_TOKEN_1,
    });
    expect(JSON.stringify(connected.status)).not.toContain(FIXTURE_TOKEN_1);
    expect(connected.status.tokens[0]?.accountIds).toEqual([FIXTURE_ACCOUNT_A, FIXTURE_ACCOUNT_B]);
  });
});
