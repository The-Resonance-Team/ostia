import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildHandoffReport,
  checkCollectorRunning,
  checkScheduler,
  handoffReport,
  parseArguments,
  runPostCutover,
} from './post-cutover.mjs';

const roots = [];
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ostia-post-cutover-'));
  roots.push(root);
  return root;
}

const DATABASE_URL = 'postgres://monitor:fixture-password@db.invalid:5433/ostia_test';

describe('post-cutover arguments', () => {
  test('defaults and environment fallbacks', () => {
    const options = parseArguments([], { DATABASE_URL });
    expect(options).toMatchObject({
      databaseUrl: DATABASE_URL,
      maxCollectorAgeMinutes: 15,
      force: false,
      json: false,
      strict: false,
    });
  });

  test('flags, including the boolean and --name=value forms', () => {
    const options = parseArguments([
      '--report-out=.scratch/report.md',
      '--force',
      '--strict',
      '--max-collector-age-minutes',
      '30',
    ]);
    expect(options).toMatchObject({
      reportOut: '.scratch/report.md',
      force: true,
      strict: true,
      maxCollectorAgeMinutes: 30,
    });
  });

  test('usage errors', () => {
    expect(() => parseArguments(['--nope'])).toThrow('Unknown option');
    expect(() => parseArguments(['--ledger', 'x.md'])).toThrow('Unknown option');
    expect(() => parseArguments(['--report-out', '--force'])).toThrow('Missing value');
    expect(() => parseArguments(['--max-collector-age-minutes', '0'])).toThrow('positive number');
    expect(() => parseArguments(['--force=yes'])).toThrow('takes no value');
  });
});

function fakeSql({ holders, acquired = false }) {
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

describe('scheduler writer', () => {
  test('without a database URL it is PENDING, never a claim', async () => {
    const result = await checkScheduler({});
    expect(result.status).toBe('PENDING');
  });

  test('one holder passes; zero or two fail', async () => {
    expect(
      (await checkScheduler({ databaseUrl: DATABASE_URL }, { sql: fakeSql({ holders: 1 }) }))
        .status,
    ).toBe('PASS');
    expect(
      (await checkScheduler({ databaseUrl: DATABASE_URL }, { sql: fakeSql({ holders: 0 }) }))
        .status,
    ).toBe('FAIL');
    const double = await checkScheduler(
      { databaseUrl: DATABASE_URL },
      { sql: fakeSql({ holders: 2 }) },
    );
    expect(double.status).toBe('FAIL');
    expect(double.detail).toContain('double writer');
  });
});

describe('collector running', () => {
  const fresh = {
    workspaces: 1,
    queued: 0,
    expiredLeases: 0,
    deadLastHour: 0,
    oldestQueuedSeconds: 0,
    lastCollector: { status: 'succeeded', finishedAt: Date.now() - 1000 },
  };
  const options = { databaseUrl: DATABASE_URL, maxCollectorAgeMinutes: 15 };
  const fake = (state) => ({
    sql: { async close() {} },
    scheduleState: async () => state,
  });

  test('without a database URL it is PENDING', async () => {
    expect((await checkCollectorRunning({})).status).toBe('PENDING');
  });

  test('a fresh run passes', async () => {
    const result = await checkCollectorRunning(options, fake(fresh));
    expect(result.status).toBe('PASS');
    expect(result.evidence.collector).toBe('succeeded');
  });

  test('no run, a stale run and an expired lease fail', async () => {
    expect(
      (await checkCollectorRunning(options, fake({ ...fresh, lastCollector: null }))).status,
    ).toBe('FAIL');
    expect(
      (
        await checkCollectorRunning(
          options,
          fake({
            ...fresh,
            lastCollector: { status: 'succeeded', finishedAt: Date.now() - 60 * 60_000 },
          }),
        )
      ).status,
    ).toBe('FAIL');
    expect(
      (await checkCollectorRunning(options, fake({ ...fresh, expiredLeases: 1 }))).status,
    ).toBe('FAIL');
  });
});

describe('handoff report', () => {
  const pendingScheduler = {
    id: 'scheduler-writer',
    status: 'PENDING',
    detail: 'no database URL was given',
  };
  const passingScheduler = {
    id: 'scheduler-writer',
    status: 'PASS',
    detail: 'exactly one scheduler holds ostia:collector:writer',
  };
  const passingCollector = {
    id: 'collector-running',
    status: 'PASS',
    detail: 'collector succeeded 5s ago, 0 queued job(s)',
  };

  test('never claims a single writer without a live probe', () => {
    const report = buildHandoffReport({ results: [pendingScheduler] });
    expect(report).toContain('makes NO claim');
    expect(report).not.toContain('exactly one scheduler session held');
  });

  test('a failed probe says do not claim a single writer', () => {
    const report = buildHandoffReport({
      results: [{ id: 'scheduler-writer', status: 'FAIL', detail: 'double writer: 2 sessions' }],
    });
    expect(report).toContain('Do not claim a single writer');
  });

  test('a live probe states one writer and a fresh collector', () => {
    const report = buildHandoffReport({ results: [passingScheduler, passingCollector] });
    expect(report).toContain('exactly one scheduler session held');
    expect(report).toContain('collector is fresh');
  });

  test('has no key ledger and keeps the tester sign-off with an owner', () => {
    const report = buildHandoffReport({ results: [] });
    expect(report).not.toMatch(/ledger/iu);
    expect(report).toContain('Tester sign-off');
    expect(report).toContain('owner: Tester');
  });
});

describe('handoff-report step', () => {
  test('is PENDING without a report path, and refuses to overwrite without --force', async () => {
    expect((await handoffReport({})).status).toBe('PENDING');
    const reportPath = join(tempRoot(), 'report.md');
    writeFileSync(reportPath, 'operator notes');
    const refused = await handoffReport({ reportOut: reportPath });
    expect(refused.status).toBe('FAIL');
    expect(refused.detail).toContain('refusing to overwrite');
    expect(readFileSync(reportPath, 'utf8')).toBe('operator notes');
    const written = await handoffReport({ reportOut: reportPath, force: true });
    expect(written.status).toBe('PASS');
    expect(readFileSync(reportPath, 'utf8')).toContain('# Ostia launch handoff report');
  });

  test('creates missing directories', async () => {
    const result = await handoffReport({ reportOut: join(tempRoot(), 'nested', 'report.md') });
    expect(result.status).toBe('PASS');
  });
});

describe('post-cutover orchestration', () => {
  test('runs every step in order and keeps going after a failure', async () => {
    const calls = [];
    const steps = [
      { id: 'a', run: async () => (calls.push('a'), { id: 'a', status: 'PASS', detail: 'ok' }) },
      { id: 'b', run: async () => (calls.push('b'), { id: 'b', status: 'FAIL', detail: 'boom' }) },
      {
        id: 'c',
        run: async () => (calls.push('c'), { id: 'c', status: 'PENDING', detail: 'later' }),
      },
    ];
    const results = await runPostCutover({}, { steps });
    expect(calls).toEqual(['a', 'b', 'c']);
    expect(results.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  test('a thrown step is a failure, not a crash', async () => {
    const results = await runPostCutover(
      {},
      {
        steps: [
          {
            id: 'a',
            run: async () => {
              throw new Error('connection refused');
            },
          },
        ],
      },
    );
    expect(results[0]).toMatchObject({ status: 'FAIL', detail: 'connection refused' });
  });
});
