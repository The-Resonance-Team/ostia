import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { TursoDatabaseAdapter } from '../../src/capabilities/database/turso.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeTurso } from '../support/fakes/turso';

// Two accounts of one Provider: each must see only its own organizations.
const credentials = tableCredentials({
  default: { tursoApiToken: 'turso-token-default' },
  work: { tursoApiToken: 'turso-token-work' },
});

describe('Turso contract (database inventory across organizations)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeTurso());
  });

  afterAll(() => {
    fake.stop();
  });

  const inventory = () => new TursoDatabaseAdapter({ credentials, fetch: fake.fetch });

  test('the default account lists its organization databases with real headroom', async () => {
    const report = await inventory().inventory('default');

    expect(report.resources).toMatchObject([
      { id: 'db-xiro-app', kind: 'turso-database', name: 'app' },
      { id: 'db-xiro-jobs', kind: 'turso-database', name: 'jobs' },
    ]);
    // 2 of 500 databases used → 99% left (floored).
    expect(report.headroom).toBe(99);
  });

  test('the work account lists its own database and its forbidden usage is unknown', async () => {
    const report = await inventory().inventory('work');

    expect(report.resources).toMatchObject([
      { id: 'db-hub-control', kind: 'turso-database', name: 'control' },
    ]);
    // The usage call is forbidden, so the headroom is unknown, not a guess.
    expect(report.headroom).toBe('unknown');
  });

  test.each(['default', 'work'])(
    'account %s never sees the other account databases',
    async (account) => {
      const names = (await inventory().inventory(account)).resources.map(
        (resource) => resource.name,
      );
      const other = account === 'default' ? 'work' : 'default';
      for (const name of other === 'work' ? ['control'] : ['app', 'jobs']) {
        expect(names).not.toContain(name);
      }
    },
  );

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({ default: { tursoApiToken: 'nope' } });
    const adapter = new TursoDatabaseAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(adapter.inventory()).rejects.toThrow(/401|unauthorized/u);
  });
});
