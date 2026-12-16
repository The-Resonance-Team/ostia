import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { VercelDeploymentsAdapter } from '../../src/capabilities/compute/vercel-deployments.adapter';
import { tableCredentials } from '../support/credentials';
import { serveEmulator, type EmulateServer } from '../support/emulate-server';

// Two Accounts of one Provider, each with its own Vercel token.
const TOKENS = { default: 'vercel-token-default', work: 'vercel-token-work' } as const;
type Account = keyof typeof TOKENS;

const credentials = tableCredentials({
  default: { vercelToken: TOKENS.default },
  work: { vercelToken: TOKENS.work },
});

// Each seeded token belongs to its own user, so the emulator scopes the
// deployments of one Account away from the other's.
const SEED = {
  tokens: {
    [TOKENS.default]: { login: 'default-user' },
    [TOKENS.work]: { login: 'work-user' },
  },
  vercel: { users: [{ username: 'default-user' }, { username: 'work-user' }] },
};

describe('Vercel contract (deployment inventory)', () => {
  let emulator: EmulateServer;

  beforeAll(async () => {
    emulator = await serveEmulator({
      service: 'vercel',
      origins: ['https://api.vercel.com'],
      seed: SEED,
    });
  });

  afterAll(async () => {
    await emulator.stop();
  });

  /** Create one deployment through the emulator's own API, as the account. */
  async function deploy(account: Account, name: string): Promise<string> {
    const response = await fetch(`${emulator.origin}/v13/deployments`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKENS[account]}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name, target: 'production' }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { uid: string };
    return body.uid;
  }

  const inventory = (account: Account) =>
    new VercelDeploymentsAdapter({ credentials, fetch: emulator.fetch }).inventory(account);

  test.each(['default', 'work'] as const)(
    'account %s lists only its own deployments',
    async (account) => {
      emulator.reset();
      const other: Account = account === 'default' ? 'work' : 'default';
      const ownId = await deploy(account, `app-${account}`);
      const otherId = await deploy(other, `app-${other}`);

      const report = await inventory(account);
      const ids = report.resources.map((resource) => resource.id);
      expect(ids).toContain(ownId);
      expect(ids).not.toContain(otherId);
      expect(report.headroom).toBe('unknown');

      // The emulator does not key the list by token value alone, so the
      // request itself proves the Account's own Credentials were used.
      expect(emulator.requests.at(-1)).toMatchObject({
        method: 'GET',
        path: '/v7/deployments?limit=100',
        authorization: `Bearer ${TOKENS[account]}`,
      });
    },
  );

  test('an account without its token fails before any request', async () => {
    emulator.reset();
    const adapter = new VercelDeploymentsAdapter({
      credentials: tableCredentials({ default: {} }),
      fetch: emulator.fetch,
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /vercel is not configured for "compute": missing vercelToken/u,
    );
    expect(emulator.requests).toEqual([]);
  });
});
