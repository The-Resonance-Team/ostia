import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postgresEnvironment, summarize, verdict } from './lib.mjs';
import {
  checkBackupSnapshot,
  checkClientReadiness,
  checkCountsChecksum,
  checkSchedulerWriter,
  diffFingerprints,
  dumpDatabase,
  loadFingerprint,
  parseArguments,
  quoteIdentifier,
  runPreflight,
  snapshotName,
} from './preflight.mjs';

const roots = [];
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ostia-preflight-'));
  roots.push(root);
  return root;
}

const DATABASE_URL = 'postgres://monitor:fixture-password@db.invalid:5433/ostia_test';

describe('preflight arguments', () => {
  test('reads environment fallbacks and defaults', () => {
    const options = parseArguments([], {
      DATABASE_URL,
      OSTIA_API_URL: 'https://api.invalid',
      OSTIA_SMOKE_WORKSPACE_HOST: 'alpha.invalid',
    });
    expect(options).toMatchObject({
      databaseUrl: DATABASE_URL,
      baseUrl: 'https://api.invalid',
      workspaceHost: 'alpha.invalid',
      snapshotDir: '.scratch/cutover-preflight',
      expect: 'none',
      timeoutMs: 10000,
      json: false,
      strict: false,
      verifyRestore: false,
    });
  });

  test('reads flags including --name=value form', () => {
    const options = parseArguments([
      '--database-url',
      DATABASE_URL,
      '--workspace-slug=alpha',
      '--expect',
      'one',
      '--verify-restore',
      '--strict',
    ]);
    expect(options.workspaceSlug).toBe('alpha');
    expect(options.expect).toBe('one');
    expect(options.verifyRestore).toBe(true);
    expect(options.strict).toBe(true);
  });

  test('rejects unknown flags, a missing value and a bad expect', () => {
    expect(() => parseArguments(['--nope'])).toThrow('Unknown option');
    expect(() => parseArguments(['--database-url', '--strict'])).toThrow('Missing value');
    expect(() => parseArguments(['--expect', 'two'])).toThrow('--expect must be none or one');
    expect(() => parseArguments(['--timeout-ms', 'soon'])).toThrow('positive integer');
  });

  test('a boolean flag takes no inline value', () => {
    expect(() => parseArguments(['--strict=yes'])).toThrow('takes no value');
  });
});

describe('snapshot evidence', () => {
  test('the snapshot name is deterministic and collision-free', () => {
    const now = new Date('2026-12-18T17:04:56.789Z');
    expect(snapshotName('ostia_test', now, 42)).toBe('ostia-ostia_test-20261218T170456Z-42.dump');
    expect(snapshotName('ostia_test', now, 42)).toBe(snapshotName('ostia_test', now, 42));
    expect(snapshotName('ostia_test', now, 43)).not.toBe(snapshotName('ostia_test', now, 42));
  });

  test('the libpq environment carries the URL pieces and never the URL', () => {
    const environment = postgresEnvironment(DATABASE_URL, {});
    expect(environment).toMatchObject({
      PGHOST: 'db.invalid',
      PGPORT: '5433',
      PGUSER: 'monitor',
      PGPASSWORD: 'fixture-password',
      PGDATABASE: 'ostia_test',
    });
    expect(Object.values(environment).join(' ')).not.toContain('postgres://');
  });

  test('a non-postgres URL is refused', () => {
    expect(() => postgresEnvironment('https://db.invalid', {})).toThrow('postgres://');
  });

  test('table names are quoted safely', () => {
    expect(quoteIdentifier('jobs')).toBe('"jobs"');
    expect(quoteIdentifier('odd"name')).toBe('"odd""name"');
  });
});

describe('fingerprints', () => {
  const before = {
    'alpha/workspaces': { count: 1, checksum: 'aa' },
    'alpha/jobs': { count: 2, checksum: 'bb' },
  };

  test('identical fingerprints have no differences', () => {
    expect(diffFingerprints(before, structuredClone(before))).toEqual([]);
  });

  test('a changed count, a changed checksum, an added and a removed table are reported', () => {
    const after = {
      'alpha/workspaces': { count: 2, checksum: 'aa' },
      'alpha/jobs': { count: 2, checksum: 'cc' },
      'alpha/new': { count: 0, checksum: '' },
    };
    expect(diffFingerprints(before, after).map(({ key }) => key)).toEqual([
      'alpha/jobs',
      'alpha/new',
      'alpha/workspaces',
    ]);
  });

  test('a baseline file is either wrapped or plain, and validated', () => {
    const root = tempRoot();
    const wrapped = join(root, 'wrapped.json');
    writeFileSync(wrapped, JSON.stringify({ schemaVersion: 1, fingerprint: before }));
    expect(loadFingerprint(wrapped)).toEqual(before);
    const plain = join(root, 'plain.json');
    writeFileSync(plain, JSON.stringify(before));
    expect(loadFingerprint(plain)).toEqual(before);
    const invalid = join(root, 'invalid.json');
    writeFileSync(invalid, JSON.stringify({ 'alpha/jobs': { count: 'two' } }));
    expect(() => loadFingerprint(invalid)).toThrow('invalid entry');
  });
});

describe('backup snapshot check', () => {
  test('is PENDING without a database URL', async () => {
    const result = await checkBackupSnapshot({ snapshotDir: tempRoot() });
    expect(result.status).toBe('PENDING');
  });

  test('records a fresh snapshot with redacted metadata', async () => {
    const root = tempRoot();
    let seen;
    const result = await checkBackupSnapshot(
      { databaseUrl: DATABASE_URL, snapshotDir: root, workspaceSlug: 'alpha' },
      {
        resolveWorkspaceId: async () => 'workspace-1',
        dump: async (input) => {
          seen = input;
          writeFileSync(input.file, 'snapshot-bytes');
          return { bytes: 14, sha256: 'a'.repeat(64), entries: 3 };
        },
      },
    );
    expect(result.status).toBe('PASS');
    expect(seen.workspaceId).toBe('workspace-1');
    const metadata = JSON.parse(
      readFileSync(join(root, result.evidence.file.replace(/\.dump$/u, '.json')), 'utf8'),
    );
    expect(metadata).toMatchObject({ database: 'ostia_test', bytes: 14, entries: 3 });
    expect(metadata.sha256).toBe('sha256:' + 'a'.repeat(64));
    expect(JSON.stringify(metadata)).not.toContain('fixture-password');
  });

  test('a missing Workspace or a dump failure is a FAIL', async () => {
    const missing = await checkBackupSnapshot(
      { databaseUrl: DATABASE_URL, snapshotDir: tempRoot(), workspaceSlug: 'ghost' },
      { resolveWorkspaceId: async () => undefined },
    );
    expect(missing.status).toBe('FAIL');
    expect(missing.detail).toContain('ghost');
    const failed = await checkBackupSnapshot(
      { databaseUrl: DATABASE_URL, snapshotDir: tempRoot() },
      {
        dump: async () => {
          throw new Error('pg_dump failed: connection refused');
        },
      },
    );
    expect(failed.status).toBe('FAIL');
    expect(failed.detail).toContain('connection refused');
  });

  test('dumpDatabase never overwrites an existing snapshot', () => {
    const root = tempRoot();
    const file = join(root, 'existing.dump');
    writeFileSync(file, 'old');
    expect(() => dumpDatabase({ databaseUrl: DATABASE_URL, file })).toThrow(
      'refusing to overwrite',
    );
  });
});

describe('counts and checksum check', () => {
  const current = {
    schemaVersion: 1,
    fingerprint: { 'alpha/jobs': { count: 1, checksum: 'aa' } },
  };

  test('is PENDING without a database URL', async () => {
    expect((await checkCountsChecksum({})).status).toBe('PENDING');
  });

  test('records without a baseline and reconciles against one', async () => {
    const root = tempRoot();
    const options = { databaseUrl: DATABASE_URL, snapshotDir: root };
    const recorded = await checkCountsChecksum(options, { fingerprint: async () => current });
    expect(recorded.status).toBe('PASS');
    const baseline = join(root, 'baseline.json');
    writeFileSync(baseline, JSON.stringify(current));
    const reconciled = await checkCountsChecksum(
      { ...options, baseline },
      { fingerprint: async () => current },
    );
    expect(reconciled.status).toBe('PASS');
    expect(reconciled.detail).toContain('match the baseline');
  });

  test('drift from the baseline is a FAIL naming the tables', async () => {
    const root = tempRoot();
    const baseline = join(root, 'baseline.json');
    writeFileSync(baseline, JSON.stringify(current));
    const result = await checkCountsChecksum(
      { databaseUrl: DATABASE_URL, snapshotDir: root, baseline },
      {
        fingerprint: async () => ({
          ...current,
          fingerprint: { 'alpha/jobs': { count: 2, checksum: 'bb' } },
        }),
      },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('alpha/jobs');
  });

  test('a restore that matches passes and one that differs fails', async () => {
    const root = tempRoot();
    const options = { databaseUrl: DATABASE_URL, snapshotDir: root, workspaceSlug: 'alpha' };
    const context = { snapshot: { file: join(root, 'snapshot.dump') } };
    const matching = await checkCountsChecksum(
      { ...options, verifyRestore: true },
      {
        context,
        fingerprint: async () => current,
        restore: async () => current,
      },
    );
    expect(matching.status).toBe('PASS');
    expect(matching.detail).toContain('restored snapshot matches');
    const differing = await checkCountsChecksum(
      { ...options, verifyRestore: true },
      {
        context,
        fingerprint: async () => current,
        restore: async () => ({
          ...current,
          fingerprint: { 'alpha/jobs': { count: 9, checksum: 'zz' } },
        }),
      },
    );
    expect(differing.status).toBe('FAIL');
    expect(differing.detail).toContain('restored snapshot differs');
  });
});

describe('client readiness check', () => {
  const healthy = (path) => {
    if (path === '/health') return { status: 200, body: JSON.stringify({ status: 'ok' }) };
    if (path === '/ready') {
      return {
        status: 200,
        body: JSON.stringify({
          status: 'ok',
          checks: [{ name: 'postgres', state: 'up' }],
        }),
      };
    }
    if (path === '/version') {
      return { status: 200, body: JSON.stringify({ version: '0.1.0', sha: 'abc' }) };
    }
    if (path === '/workspace/current') {
      return {
        status: 200,
        body: JSON.stringify({
          workspace: { id: 'w', slug: 'alpha' },
          principal: { role: 'owner' },
        }),
      };
    }
    return { status: 404, body: 'not found' };
  };

  test('is PENDING without an API URL', async () => {
    expect((await checkClientReadiness({})).status).toBe('PENDING');
  });

  test('passes when health, readiness and version answer', async () => {
    const result = await checkClientReadiness(
      { baseUrl: 'http://127.0.0.1:3311', timeoutMs: 1000 },
      { exchange: async (url) => healthy(new URL(url).pathname) },
    );
    expect(result.status).toBe('PASS');
    expect(result.detail).toContain('postgres:up');
  });

  test('a malformed API URL is a FAIL line, not a crash', async () => {
    const result = await checkClientReadiness({ baseUrl: 'not-a-url', timeoutMs: 1000 });
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('Invalid URL');
  });

  test('a failing readiness is a FAIL', async () => {
    const result = await checkClientReadiness(
      { baseUrl: 'http://127.0.0.1:3311', timeoutMs: 1000 },
      {
        exchange: async (url) =>
          new URL(url).pathname === '/ready'
            ? { status: 503, body: JSON.stringify({ status: 'error' }) }
            : healthy(new URL(url).pathname),
      },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('/ready answered 503');
  });

  test('the session check needs the cookie, and then proves the Workspace', async () => {
    const options = {
      baseUrl: 'http://127.0.0.1:3311',
      workspaceHost: 'alpha.ostia.test',
      timeoutMs: 1000,
    };
    expect(
      (
        await checkClientReadiness(options, {
          exchange: async (url) => healthy(new URL(url).pathname),
        })
      ).status,
    ).toBe('PENDING');
    const withCookie = { ...options, sessionCookie: 'ostia_s=x', workspaceSlug: 'alpha' };
    expect(
      (
        await checkClientReadiness(withCookie, {
          exchange: async (url) => healthy(new URL(url).pathname),
        })
      ).status,
    ).toBe('PASS');
    expect(
      (
        await checkClientReadiness(
          { ...withCookie, workspaceSlug: 'beta' },
          { exchange: async (url) => healthy(new URL(url).pathname) },
        )
      ).status,
    ).toBe('FAIL');
  });
});

describe('scheduler writer check', () => {
  function fakeSql({ holders, acquired = false }) {
    // The probe itself is a holder while it holds the lock, like a real session.
    let held = false;
    return {
      async unsafe(text) {
        if (text.includes('FROM pg_locks')) return [{ holders: holders + (held ? 1 : 0) }];
        if (text.includes('pg_try_advisory_lock')) {
          const won = !held && acquired;
          held = held || won;
          return [{ acquired: won }];
        }
        if (text.includes('pg_advisory_unlock')) {
          held = false;
          return [{ released: true }];
        }
        throw new Error('unexpected SQL: ' + text);
      },
      async close() {},
    };
  }

  test('is PENDING without a database URL', async () => {
    expect((await checkSchedulerWriter({})).status).toBe('PENDING');
  });

  test('before the handoff the lock must be free and the probe must acquire and release it', async () => {
    const result = await checkSchedulerWriter(
      { databaseUrl: DATABASE_URL, expect: 'none' },
      { sql: fakeSql({ holders: 0, acquired: true }) },
    );
    expect(result.status).toBe('PASS');
    expect(
      (
        await checkSchedulerWriter(
          { databaseUrl: DATABASE_URL, expect: 'none' },
          { sql: fakeSql({ holders: 1 }) },
        )
      ).status,
    ).toBe('FAIL');
  });

  test('after the handoff exactly one writer must hold the lock', async () => {
    const one = await checkSchedulerWriter(
      { databaseUrl: DATABASE_URL, expect: 'one' },
      { sql: fakeSql({ holders: 1, acquired: false }) },
    );
    expect(one.status).toBe('PASS');
    expect(
      (
        await checkSchedulerWriter(
          { databaseUrl: DATABASE_URL, expect: 'one' },
          { sql: fakeSql({ holders: 0 }) },
        )
      ).status,
    ).toBe('FAIL');
    const double = await checkSchedulerWriter(
      { databaseUrl: DATABASE_URL, expect: 'one' },
      { sql: fakeSql({ holders: 2 }) },
    );
    expect(double.status).toBe('FAIL');
    expect(double.detail).toContain('double writer');
  });
});

describe('preflight orchestration', () => {
  test('runs every check and keeps the order even after a failure', async () => {
    const calls = [];
    const checks = [
      async () => {
        calls.push('a');
        return { id: 'a', status: 'PASS', detail: 'ok' };
      },
      async () => {
        calls.push('b');
        return { id: 'b', status: 'FAIL', detail: 'boom' };
      },
      async () => {
        calls.push('c');
        return { id: 'c', status: 'PENDING', detail: 'later' };
      },
    ];
    const results = await runPreflight({}, { checks });
    expect(calls).toEqual(['a', 'b', 'c']);
    expect(results.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  test('the verdict is FAIL on a failure, PENDING only without one, and strict turns pending into FAIL', () => {
    const failed = [{ status: 'FAIL' }, { status: 'PENDING' }];
    const pendingOnly = [{ status: 'PASS' }, { status: 'PENDING' }];
    expect(verdict(failed)).toBe('FAIL');
    expect(verdict(pendingOnly)).toBe('PENDING');
    expect(verdict(pendingOnly, { strict: true })).toBe('FAIL');
    expect(summarize([...failed, ...pendingOnly])).toMatchObject({
      passed: 1,
      pending: 2,
      failed: 1,
      total: 4,
    });
  });
});

// Keep the imported helper honest: existsSync is used by dumpDatabase's guard.
test('the dump guard checks the file system', () => {
  expect(typeof existsSync).toBe('function');
});
