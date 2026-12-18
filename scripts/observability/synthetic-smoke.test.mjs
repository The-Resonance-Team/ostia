import { describe, expect, test } from 'bun:test';
import { parseArguments, summarizeJobQueue, UsageError } from './synthetic-smoke.mjs';

describe('parseArguments', () => {
  test('requires a base URL', () => {
    expect(() => parseArguments([], {})).toThrow(UsageError);
  });

  test('reads flags and keeps secrets out of the defaults', () => {
    const options = parseArguments(
      [
        '--base-url',
        'http://127.0.0.1:3311',
        '--apex-host',
        'ostia.test',
        '--tenant-host',
        'alpha.ostia.test',
        '--fixture-auth',
        '--strict',
        '--timeout-ms',
        '2500',
      ],
      {},
    );
    expect(options).toMatchObject({
      baseUrl: 'http://127.0.0.1:3311',
      apexHost: 'ostia.test',
      tenantHost: 'alpha.ostia.test',
      fixtureAuth: true,
      strict: true,
      timeoutMs: 2500,
      sessionCookie: undefined,
      gatewayKey: undefined,
    });
  });

  test('falls back to the environment for secrets', () => {
    const options = parseArguments(['--base-url', 'http://127.0.0.1:3311'], {
      OSTIA_SMOKE_SESSION_COOKIE: 'ostia_s_x=y',
      OSTIA_SMOKE_DATABASE_URL: 'postgres://monitor@db.invalid/ostia',
    });
    expect(options.sessionCookie).toBe('ostia_s_x=y');
    expect(options.databaseUrl).toBe('postgres://monitor@db.invalid/ostia');
  });

  test('rejects an unknown option and a bad timeout', () => {
    expect(() => parseArguments(['--nope'], {})).toThrow(UsageError);
    expect(() =>
      parseArguments(['--base-url', 'http://127.0.0.1:3311', '--timeout-ms', 'soon'], {}),
    ).toThrow(UsageError);
  });
});

describe('summarizeJobQueue', () => {
  const clean = {
    workspaces: 1,
    queued: 0,
    expiredLeases: 0,
    deadLastHour: 0,
    oldestQueuedSeconds: 0,
  };

  test('an empty healthy queue has no problem', () => {
    expect(summarizeJobQueue(clean)).toEqual([]);
  });

  test('an overdue queued job is a problem', () => {
    expect(summarizeJobQueue({ ...clean, queued: 1, oldestQueuedSeconds: 901 })).toContain(
      'oldest queued job is 901s old',
    );
  });

  test('expired leases and fresh dead jobs are problems', () => {
    expect(summarizeJobQueue({ ...clean, expiredLeases: 2 })).toContain('2 expired lease(s)');
    expect(summarizeJobQueue({ ...clean, deadLastHour: 1 })).toContain(
      '1 dead job(s) in the last hour',
    );
  });
});
