import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SentryMonitoringAdapter } from '../../src/capabilities/monitoring/sentry.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeSentry } from '../support/fakes/sentry';

// Two accounts of one Provider: each must see only its own organizations and projects.
const credentials = tableCredentials({
  default: { sentryAuthToken: 'token-default' },
  work: { sentryAuthToken: 'token-work' },
});

describe('Sentry contract (inventory, two accounts, Link pagination)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeSentry());
  });

  afterAll(() => {
    fake.stop();
  });

  const adapter = () => new SentryMonitoringAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s sees its own projects', async (account) => {
    const report = await adapter().inventory(account);
    expect(report.headroom).toBe('unknown');
    const names = report.resources.map((resource) => resource.name);
    if (account === 'default') {
      // 105 projects in the first org: two pages at per_page=100 (100, then 5).
      expect(names).toContain('project-001');
      expect(names).toContain('project-105');
      expect(names).toContain('dark-matter');
      expect(names).not.toContain('payroll');
    } else {
      expect(names).toEqual(['payroll']);
    }
    expect(report.resources.every((resource) => resource.kind === 'sentry-project')).toBe(true);
  });

  test('follows the Link header until results="false"', async () => {
    const before = fake.requests.length;
    const report = await adapter().inventory('default');
    // 105 + 1 projects: exactly what the fake holds, so pagination neither lost nor repeated one.
    expect(report.resources).toHaveLength(106);
    expect(new Set(report.resources.map((resource) => resource.id)).size).toBe(106);
    const projectPages = fake.requests
      .slice(before)
      .filter((request) => request.path.includes('/the-interstellar-jurisdiction/projects/'));
    // 105 projects at per_page=100: two pages, the second one results="false".
    expect(projectPages).toHaveLength(2);
  });

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({ default: { sentryAuthToken: 'nope' } });
    const wrong = new SentryMonitoringAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(wrong.inventory()).rejects.toThrow(/401/u);
  });
});
