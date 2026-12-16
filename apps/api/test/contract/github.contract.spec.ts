import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { GithubActionsComputeAdapter } from '../../src/capabilities/compute/github-actions.adapter';
import { tableCredentials } from '../support/credentials';
import { serveEmulator, type EmulateServer } from '../support/emulate-server';

// Two Accounts of one Provider, each with its own GitHub token.
const TOKENS = { default: 'gh-token-default', work: 'gh-token-work' } as const;
type Account = keyof typeof TOKENS;

const credentials = tableCredentials({
  default: { githubToken: TOKENS.default },
  work: { githubToken: TOKENS.work },
});

// strict_scopes makes the emulator reject tokens it did not issue, like the
// real API rejects a bad token. Each token belongs to its own user, so each
// Account's repository list is its own.
const SEED = {
  tokens: {
    [TOKENS.default]: { login: 'default-user' },
    [TOKENS.work]: { login: 'work-user' },
  },
  github: {
    strict_scopes: true,
    users: [{ login: 'default-user' }, { login: 'work-user' }],
    repos: [
      { owner: 'default-user', name: 'default-repo', auto_init: true },
      { owner: 'work-user', name: 'work-repo', auto_init: true },
    ],
  },
};

describe('GitHub contract (Actions workflow inventory)', () => {
  let emulator: EmulateServer;

  beforeAll(async () => {
    emulator = await serveEmulator({
      service: 'github',
      origins: ['https://api.github.com'],
      seed: SEED,
    });
  });

  afterAll(async () => {
    await emulator.stop();
  });

  const inventory = (account: Account) =>
    new GithubActionsComputeAdapter({ credentials, fetch: emulator.fetch }).inventory(account);

  test.each(['default', 'work'] as const)(
    'account %s asks for workflows only where it is admin, with its own token',
    async (account) => {
      const start = emulator.requests.length;
      const report = await inventory(account);

      // emulate 0.15 exposes the workflow list but has no way to seed or
      // create a workflow, so the inventory is empty; what this proves is the
      // repository scoping and the Credentials of each Account.
      expect(report).toEqual({ resources: [], headroom: 'unknown' });

      const seen = emulator.requests.slice(start);
      const workflowRepos = seen
        .filter((request) => request.path.includes('/actions/workflows'))
        .map((request) => request.path.split('/actions/workflows')[0]);
      expect(workflowRepos).toEqual([
        account === 'default' ? '/repos/default-user/default-repo' : '/repos/work-user/work-repo',
      ]);
      for (const request of seen) {
        expect(request.authorization).toBe(`Bearer ${TOKENS[account]}`);
      }
    },
  );

  test('a token the emulator did not issue is a 401, not an empty list', async () => {
    const adapter = new GithubActionsComputeAdapter({
      credentials: tableCredentials({ default: { githubToken: 'not-a-token' } }),
      fetch: emulator.fetch,
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /GitHub repository list failed with 401 .*: Bad credentials/u,
    );
  });
});
