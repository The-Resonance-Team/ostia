import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildHandoffReport,
  checkCollectorRunning,
  checkKeyLedger,
  checkScheduler,
  entryProblems,
  evidenceLooksSecret,
  handoffReport,
  isPlaceholder,
  parseArguments,
  parseLedger,
  runPostCutover,
  validateLedger,
} from './post-cutover.mjs';

const roots = [];
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ostia-post-cutover-'));
  roots.push(root);
  return root;
}

const DATABASE_URL = 'postgres://monitor:fixture-password@db.invalid:5433/ostia_test';

function ledgerMarkdown({
  entries = [],
  operatorInputs = [],
  signOff = [],
  extraLedgerTable,
} = {}) {
  const entryRow = (entry) =>
    '| ' +
    [
      entry.id,
      entry.item ?? '',
      entry.kind ?? '',
      entry.issuer ?? '',
      entry.consumer ?? '',
      entry.scope ?? '',
      entry.oldRef ?? '',
      entry.newRef ?? '',
      entry.status ?? '',
      entry.owner ?? '',
      entry.evidence ?? '',
    ].join(' | ') +
    ' |';
  const inputRow = (row) =>
    '| ' +
    [row.input, row.neededFor ?? '', row.where ?? '', row.owner ?? '', row.status ?? ''].join(
      ' | ',
    ) +
    ' |';
  const signOffRow = (row) =>
    '| ' + [row.role, row.handle ?? '', row.decision ?? '', row.date ?? ''].join(' | ') + ' |';
  return [
    '# Test key ledger',
    '',
    '## Ledger',
    '',
    '| ID | Item | Kind | Issuer | Consumer | Scope | Old ref | New ref | Status | Owner | Evidence |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...entries.map(entryRow),
    ...(extraLedgerTable ? ['', ...extraLedgerTable] : []),
    '',
    '## Operator inputs',
    '',
    '| Input | Needed for | Where it lives | Owner | Status |',
    '| --- | --- | --- | --- | --- |',
    ...operatorInputs.map(inputRow),
    '',
    '## Sign-off',
    '',
    '| Role | Handle | Decision | Date |',
    '| --- | --- | --- | --- |',
    ...signOff.map(signOffRow),
    '',
  ].join('\n');
}

function parsedLedger(options) {
  const ledger = parseLedger(ledgerMarkdown(options));
  ledger.report = validateLedger(ledger);
  return ledger;
}

const revoked = {
  id: 'KL-01',
  item: 'tester CLI gateway key',
  kind: 'gateway key',
  issuer: 'Hub -> Ostia',
  oldRef: 'key: fixture-01',
  newRef: 'key: fixture-11',
  status: 'revoked',
  owner: 'Platform/release',
  evidence: 'issue comment 123: Hub confirmed revoke 2026-12-19T10:00Z',
};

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
      '--ledger=.scratch/ledger.md',
      '--report-out',
      '.scratch/report.md',
      '--force',
      '--strict',
      '--max-collector-age-minutes',
      '30',
    ]);
    expect(options).toMatchObject({
      ledger: '.scratch/ledger.md',
      reportOut: '.scratch/report.md',
      force: true,
      strict: true,
      maxCollectorAgeMinutes: 30,
    });
  });

  test('usage errors', () => {
    expect(() => parseArguments(['--nope'])).toThrow('Unknown option');
    expect(() => parseArguments(['--ledger', '--force'])).toThrow('Missing value');
    expect(() => parseArguments(['--max-collector-age-minutes', '0'])).toThrow('positive number');
    expect(() => parseArguments(['--force=yes'])).toThrow('takes no value');
  });
});

describe('ledger parsing', () => {
  test('reads the Ledger, Operator inputs and Sign-off tables', () => {
    const ledger = parseLedger(
      ledgerMarkdown({
        entries: [revoked],
        operatorInputs: [
          {
            input: 'Hub admin credential',
            neededFor: 'revocation',
            where: 'Secret store',
            owner: 'Maintainer',
            status: 'PENDING (maintainer)',
          },
        ],
        signOff: [
          {
            role: 'Tester',
            handle: '@tester',
            decision: '[x] Subdomain [x] Clients',
            date: '2026-12-19',
          },
        ],
      }),
    );
    expect(ledger.hasLedgerTable).toBe(true);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({
      id: 'KL-01',
      oldRef: 'key: fixture-01',
      newRef: 'key: fixture-11',
      status: 'revoked',
    });
    expect(ledger.operatorInputs[0]).toMatchObject({
      input: 'Hub admin credential',
      owner: 'Maintainer',
    });
    expect(ledger.signOff[0]).toMatchObject({ role: 'Tester', handle: '@tester' });
  });

  test('every table under the Ledger heading is read', () => {
    const second = [
      '| ID | Item | Kind | Issuer | Consumer | Scope | Old ref | New ref | Status | Owner | Evidence |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| KL-02 | MCP consent | MCP OAuth grant | Hub -> Ostia | mcp-client-a | Read | client: 2 | grant: 12 | revoked | Product owner | issue comment 9 |',
    ];
    const ledger = parseLedger(ledgerMarkdown({ entries: [revoked], extraLedgerTable: second }));
    expect(ledger.entries.map(({ id }) => id)).toEqual(['KL-01', 'KL-02']);
  });

  test('a document without a Ledger table is reported as such', () => {
    const ledger = parseLedger('# Nothing here\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
    expect(ledger.hasLedgerTable).toBe(false);
    expect(ledger.entries).toEqual([]);
  });
});

describe('ledger rules', () => {
  test('placeholders are not evidence', () => {
    for (const value of [
      '',
      ' ',
      '-',
      'n/a',
      'TBD',
      'todo',
      'pending',
      'example link',
      '[OPERATOR]',
      '<link>',
    ]) {
      expect(isPlaceholder(value)).toBe(true);
    }
    for (const value of [
      'issue comment 12',
      'https://example.invalid/evidence',
      'req-1234',
      'sha256:abcdef',
    ]) {
      expect(isPlaceholder(value)).toBe(false);
    }
  });

  test('a secret-shaped evidence value is detected', () => {
    expect(evidenceLooksSecret('postgres://user:pass@db.invalid/ostia')).toBe(true);
    expect(evidenceLooksSecret('PASSWORD=hunter2')).toBe(true);
    expect(evidenceLooksSecret('ghp_abcdefghij')).toBe(true);
    expect(evidenceLooksSecret('issue comment 12')).toBe(false);
    expect(evidenceLooksSecret('sha256:3407fade5a04de5038')).toBe(false);
  });

  test('required fields follow the status model', () => {
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'needed' })).toEqual([
      'Old ref is missing',
      'Owner is missing',
    ]);
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'reissued', newRef: 'key: 2' })).toEqual([
      'Evidence is missing',
    ]);
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'blocked', owner: 'API/data' })).toEqual([
      'reason is missing',
    ]);
    expect(
      entryProblems({
        id: 'KL-1',
        item: 'x',
        status: 'blocked',
        owner: 'API/data',
        evidence: 'waiting on Provider credential',
      }),
    ).toEqual([]);
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'revoked' })).toEqual([
      'Evidence is missing',
    ]);
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'not-applicable' })).toEqual([
      'reason is missing',
    ]);
    expect(entryProblems({ id: 'KL-1', item: 'x', status: 'signed-off' })).toEqual([
      'unknown status "signed-off"',
    ]);
  });
});

describe('key-ledger check', () => {
  test('is PENDING without a ledger', async () => {
    expect((await checkKeyLedger({})).status).toBe('PENDING');
  });

  test('an unreadable ledger is a FAIL', async () => {
    const result = await checkKeyLedger({ ledger: join(tempRoot(), 'missing.md') });
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('cannot read');
  });

  test('an empty ledger is a FAIL', async () => {
    const result = await checkKeyLedger(
      { ledger: 'empty.md' },
      { readLedger: () => '# no table\n' },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('no ledger entries');
  });

  test('all terminal with evidence is a PASS', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      { readLedger: () => ledgerMarkdown({ entries: [revoked] }) },
    );
    expect(result.status).toBe('PASS');
    expect(result.evidence).toMatchObject({ total: 1, terminal: 1, blocked: 0, open: 0 });
  });

  test('a terminal row without evidence is a FAIL that names it', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      { readLedger: () => ledgerMarkdown({ entries: [{ ...revoked, evidence: '' }] }) },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('KL-01');
    expect(result.detail).toContain('Evidence is missing');
  });

  test('a placeholder evidence is a FAIL', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      { readLedger: () => ledgerMarkdown({ entries: [{ ...revoked, evidence: 'example link' }] }) },
    );
    expect(result.status).toBe('FAIL');
  });

  test('a blocked row needs an owner, and with one it is PENDING not FAIL', async () => {
    const unowned = await checkKeyLedger(
      { ledger: 'ledger.md' },
      {
        readLedger: () =>
          ledgerMarkdown({
            entries: [
              { ...revoked, status: 'blocked', owner: '', evidence: 'Provider credential missing' },
            ],
          }),
      },
    );
    expect(unowned.status).toBe('FAIL');
    expect(unowned.detail).toContain('Owner is missing');
    const owned = await checkKeyLedger(
      { ledger: 'ledger.md' },
      {
        readLedger: () =>
          ledgerMarkdown({
            entries: [
              {
                ...revoked,
                status: 'blocked',
                owner: 'API/data',
                evidence: 'Provider credential missing',
              },
            ],
          }),
      },
    );
    expect(owned.status).toBe('PENDING');
    expect(owned.detail).toContain('KL-01 (blocked)');
  });

  test('an open row keeps the ledger pending', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      {
        readLedger: () =>
          ledgerMarkdown({
            entries: [{ ...revoked, status: 'verified', evidence: 'request id req-1' }],
          }),
      },
    );
    expect(result.status).toBe('PENDING');
  });

  test('an operator input that is PENDING without an owner is a FAIL', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      {
        readLedger: () =>
          ledgerMarkdown({
            entries: [revoked],
            operatorInputs: [{ input: 'Hub admin credential', status: 'PENDING (maintainer)' }],
          }),
      },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('PENDING without an owner');
  });

  test('a secret pasted as evidence is a FAIL and is not repeated', async () => {
    const result = await checkKeyLedger(
      { ledger: 'ledger.md' },
      {
        readLedger: () =>
          ledgerMarkdown({
            entries: [{ ...revoked, evidence: 'postgres://u:fixture@db.invalid/x' }],
          }),
      },
    );
    expect(result.status).toBe('FAIL');
    expect(result.detail).toContain('looks like a secret');
    expect(JSON.stringify(result)).not.toContain('fixture@db.invalid');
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
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [revoked] }),
      results: [pendingScheduler],
      generatedAt: '2026-12-19T00:00:00.000Z',
    });
    expect(report).toContain('NO claim');
    expect(report).not.toContain('exactly one scheduler session held');
  });

  test('a failed probe says do not claim a single writer', () => {
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [revoked] }),
      results: [{ id: 'scheduler-writer', status: 'FAIL', detail: 'double writer: 2 sessions' }],
    });
    expect(report).toContain('Do not claim a single writer');
  });

  test('a live probe states one writer and a fresh collector', () => {
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [revoked] }),
      results: [passingScheduler, passingCollector],
    });
    expect(report).toContain('exactly one scheduler session held');
    expect(report).toContain('collector is fresh');
  });

  test('has every handoff section', () => {
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [revoked] }),
      results: [passingScheduler, passingCollector],
    });
    for (const heading of [
      '## Summary',
      '## Verification',
      '## Runs',
      '## Reconciled upstream effects',
      '## Revoked grants',
      '## Discrepancies and how they were handled',
      '## Ledger',
      '## PENDING items and owners',
      '## Tester sign-off',
      '## Handoff checklist',
    ]) {
      expect(report).toContain(heading);
    }
  });

  test('revoked rows appear with their old ref and evidence', () => {
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [revoked] }),
      results: [passingScheduler, passingCollector],
    });
    expect(report).toContain('key: fixture-01');
    expect(report).toContain('issue comment 123');
  });

  test('blocked rows appear as pending with their owner', () => {
    const blocked = {
      ...revoked,
      id: 'KL-03',
      status: 'blocked',
      owner: 'API/data',
      evidence: 'Provider credential missing',
    };
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [blocked] }),
      results: [passingScheduler, passingCollector],
    });
    expect(report).toContain('KL-03 (blocked)');
    expect(report).toContain('owner: API/data');
  });

  test('secret-shaped evidence is redacted in the report', () => {
    const leaky = { ...revoked, evidence: 'postgres://u:fixture@db.invalid/x' };
    const report = buildHandoffReport({
      ledger: parsedLedger({ entries: [leaky] }),
      results: [passingScheduler, passingCollector],
    });
    expect(report).not.toContain('fixture@db.invalid');
    expect(report).toContain('redacted');
  });

  test('every PENDING bullet names an owner', () => {
    const report = buildHandoffReport({
      ledger: parsedLedger({
        entries: [{ ...revoked, status: 'needed', oldRef: 'key: 1', owner: 'Platform/release' }],
      }),
      results: [pendingScheduler],
    });
    const section = report.split('## PENDING items and owners')[1].split('## Tester sign-off')[0];
    const bullets = section.split('\n').filter((line) => line.startsWith('- '));
    expect(bullets.length).toBeGreaterThan(0);
    for (const bullet of bullets) expect(bullet).toContain('owner:');
  });
});

describe('handoff-report step', () => {
  test('is PENDING without a report path, and refuses to overwrite without --force', async () => {
    const root = tempRoot();
    const ledgerPath = join(root, 'ledger.md');
    writeFileSync(ledgerPath, ledgerMarkdown({ entries: [revoked] }));
    expect((await handoffReport({ ledger: ledgerPath })).status).toBe('PENDING');
    const reportPath = join(root, 'report.md');
    writeFileSync(reportPath, 'operator notes');
    const refused = await handoffReport({ ledger: ledgerPath, reportOut: reportPath });
    expect(refused.status).toBe('FAIL');
    expect(refused.detail).toContain('refusing to overwrite');
    expect(readFileSync(reportPath, 'utf8')).toBe('operator notes');
    const written = await handoffReport({ ledger: ledgerPath, reportOut: reportPath, force: true });
    expect(written.status).toBe('PASS');
    expect(readFileSync(reportPath, 'utf8')).toContain('# Wave 9 cutover handoff report');
  });

  test('uses the ledger the key-ledger step parsed', async () => {
    const root = tempRoot();
    const context = { ledger: parsedLedger({ entries: [revoked] }), results: [] };
    const result = await handoffReport(
      { ledger: 'not-read.md', reportOut: join(root, 'nested', 'report.md') },
      { context },
    );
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
