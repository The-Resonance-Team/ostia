import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { NeonDatabaseAdapter } from '../../src/capabilities/database/neon.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeNeon } from '../support/fakes/neon';

// Two accounts of one Provider: each must see only its own projects.
const credentials = tableCredentials({
  default: { neonApiKey: 'neon-token-default' },
  work: { neonApiKey: 'neon-token-work' },
});

describe('Neon contract (project inventory)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeNeon());
  });

  afterAll(() => {
    fake.stop();
  });

  const inventory = () => new NeonDatabaseAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s lists its own projects', async (account) => {
    const report = await inventory().inventory(account);

    expect(report.headroom).toBe('unknown');
    expect(report.resources.map((resource) => resource.kind)).toEqual(
      report.resources.map(() => 'neon-project'),
    );
    expect(report.resources.map((resource) => resource.name)).toContain(`app-${account}`);
    // The other account's projects never leak in.
    const other = account === 'default' ? 'work' : 'default';
    expect(report.resources.map((resource) => resource.name)).not.toContain(`app-${other}`);
  });

  test('the work account has two projects and follows the cursor across pages', async () => {
    const report = await inventory().inventory('work');

    // Two projects with a page size of one: two request pages, both projects.
    expect(report.resources.map((resource) => resource.name).sort()).toEqual([
      'app-work',
      'staging-work',
    ]);
    const projectCalls = fake.requests.filter((request) => request.path === '/api/v2/projects');
    expect(projectCalls.length).toBeGreaterThanOrEqual(3);
  });

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({ default: { neonApiKey: 'nope' } });
    const adapter = new NeonDatabaseAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(adapter.inventory()).rejects.toThrow(/401|invalid api key/u);
  });
});
