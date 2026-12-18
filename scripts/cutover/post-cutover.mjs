#!/usr/bin/env bun
/**
 * Wave 9.3 post-cutover verification and handoff for the Hub to Ostia cutover.
 *
 * This runs after the runbook's five steps, on the real cutover environment:
 *
 *   1. scheduler-writer: the same advisory-lock probe as the pre-flight, now
 *      with --expect one. Exactly one session must hold the collector writer
 *      lock and a second acquire must be refused. This is the only source of a
 *      "no duplicate scheduler" claim: without a live probe the script never
 *      says it.
 *   2. collector-running: the collector under that writer has a recent run in
 *      collector_runs (read inside each Workspace's tenant context).
 *   3. key-ledger: every row of the completed key/grant ledger has a final
 *      status and the evidence that status requires, or is blocked with an
 *      owner and a reason. Rows without evidence are reported by ID.
 *   4. handoff-report: writes the handoff report skeleton from the ledger,
 *      with Runs, reconciled upstream effects, revoked grants, discrepancies
 *      and tester sign-off sections.
 *
 * Usage:
 *   bun scripts/cutover/post-cutover.mjs \
 *     --ledger .scratch/cutover-ledger.md \
 *     --database-url "$DATABASE_URL" \
 *     --report-out docs/migration/wave9/cutover-report.md
 *
 * Secrets come from flags or DATABASE_URL; they are never printed. Real smoke
 * on the real environment, real key/credential revocation and the tester
 * sign-off stay PENDING with an owner until a person does them.
 */
import { SQL } from 'bun';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  COLLECTOR_LOCK,
  UsageError,
  exitCode,
  fail,
  formatResult,
  parseFlags,
  pass,
  pending,
  printResults,
} from './lib.mjs';
import { checkSchedulerWriter } from './preflight.mjs';
import { scheduleState } from './smoke.mjs';

const FLAGS = {
  '--ledger': { key: 'ledger' },
  '--database-url': { key: 'databaseUrl' },
  '--workspace-slug': { key: 'workspaceSlug' },
  '--max-collector-age-minutes': { key: 'maxCollectorAgeMinutes' },
  '--report-out': { key: 'reportOut' },
  '--force': { key: 'force', boolean: true },
  '--json': { key: 'json', boolean: true },
  '--strict': { key: 'strict', boolean: true },
};

export function parseArguments(argv, env = process.env) {
  const options = parseFlags(argv, FLAGS, {
    databaseUrl: env.DATABASE_URL,
    maxCollectorAgeMinutes: '15',
    force: false,
    json: false,
    strict: false,
  });
  const age = Number(options.maxCollectorAgeMinutes);
  if (!Number.isFinite(age) || age <= 0) {
    throw new UsageError('--max-collector-age-minutes must be a positive number');
  }
  options.maxCollectorAgeMinutes = age;
  return options;
}

/**
 * The writer lock probe, after the handoff: one writer, and a second acquire
 * must be refused. Reuses the pre-flight check so both scripts ask the
 * database the same question.
 */
export function checkScheduler(options, deps = {}) {
  return checkSchedulerWriter({ ...options, expect: 'one' }, deps);
}

/** The collector under the single writer must have a recent recorded run. */
export async function checkCollectorRunning(options, deps = {}) {
  const id = 'collector-running';
  if (!options.databaseUrl) {
    return pending(id, 'no database URL was given', [
      'Pass --database-url (or DATABASE_URL) to read collector_runs.',
    ]);
  }
  const sql = deps.sql ?? new SQL(options.databaseUrl, { max: 1 });
  const close = !deps.sql;
  try {
    const read = deps.scheduleState ?? scheduleState;
    const state = await read(sql, options.workspaceSlug);
    const now = deps.now ? deps.now() : Date.now();
    const maxAge = (options.maxCollectorAgeMinutes ?? 15) * 60_000;
    if (!state.lastCollector) {
      return fail(id, 'no collector run is recorded; the scheduler has not dispatched');
    }
    const age = now - state.lastCollector.finishedAt;
    if (!(age <= maxAge)) {
      return fail(
        id,
        'the last collector run finished ' +
          Math.max(0, Math.round(age / 60_000)) +
          ' minute(s) ago (limit ' +
          maxAge / 60_000 +
          ')',
      );
    }
    if (state.expiredLeases > 0) {
      return fail(id, state.expiredLeases + ' job lease(s) expired under the collector');
    }
    return pass(
      id,
      'collector ' +
        state.lastCollector.status +
        ' ' +
        Math.round(age / 1000) +
        's ago, ' +
        state.queued +
        ' queued job(s)',
      {
        collector: state.lastCollector.status,
        collectorAgeSeconds: Math.round(age / 1000),
        queued: state.queued,
      },
    );
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  } finally {
    if (close) await sql.close();
  }
}

/** Ledger statuses from docs/migration/wave9/key-ledger-template.md. */
export const LEDGER_STATUSES = {
  needed: { terminal: false, required: ['oldRef', 'owner'] },
  reissued: { terminal: false, required: ['newRef', 'evidence'] },
  'client-updated': { terminal: false, required: ['evidence'] },
  verified: { terminal: false, required: ['evidence'] },
  'revoke-pending': { terminal: false, required: ['oldRef', 'owner'] },
  revoked: { terminal: true, required: ['evidence'] },
  retired: { terminal: true, required: ['evidence'] },
  blocked: { terminal: false, required: ['owner', 'reason'] },
  'not-applicable': { terminal: true, required: ['reason'] },
};

const FIELD_LABELS = {
  oldRef: 'Old ref',
  newRef: 'New ref',
  owner: 'Owner',
  evidence: 'Evidence',
  reason: 'reason',
};

const PLACEHOLDER_VALUES = new Set([
  '',
  '-',
  '--',
  '---',
  'n/a',
  'na',
  'none',
  'null',
  'tbd',
  'todo',
  'pending',
  'example',
  'example link',
  'operator',
  '[operator]',
]);

/** True for an empty cell or a template placeholder, never for real evidence. */
export function isPlaceholder(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (PLACEHOLDER_VALUES.has(text)) return true;
  if (/^<[^>]*>$/u.test(text)) return true;
  if (/^\[[^\]]*\]$/u.test(text)) return true;
  if (text.startsWith('example ')) return true;
  return false;
}

const SECRET_SHAPES = [
  /password\s*=/iu,
  /postgres(?:ql)?:\/\/[^\s]*@/iu,
  /bearer\s+[a-z0-9._-]{8,}/iu,
  /-----BEGIN [A-Z ]+-----/u,
  /\b(?:ghp|gho|ghs|github_pat|sk-live|sk_test|xox[baprs])_[A-Za-z0-9_-]{8,}/u,
];

/** Evidence is never a secret or a connection string; the ledger stores refs. */
export function evidenceLooksSecret(value) {
  return SECRET_SHAPES.some((pattern) => pattern.test(String(value ?? '')));
}

/** What one ledger row is missing for the status it claims. */
export function entryProblems(entry) {
  const problems = [];
  if (!entry.id) problems.push('no ID');
  if (!entry.item) problems.push('no Item');
  const definition = LEDGER_STATUSES[entry.status];
  if (!definition) {
    problems.push(entry.status ? 'unknown status "' + entry.status + '"' : 'no status');
  } else {
    for (const field of definition.required) {
      const value =
        field === 'reason'
          ? !isPlaceholder(entry.reason)
            ? entry.reason
            : entry.evidence
          : entry[field];
      if (isPlaceholder(value)) problems.push(FIELD_LABELS[field] + ' is missing');
    }
  }
  if (entry.evidence && evidenceLooksSecret(entry.evidence)) {
    problems.push('Evidence looks like a secret or connection string');
  }
  return problems;
}

function normalizeHeader(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/gu, '');
}

function splitCells(line) {
  const trimmed = line.trim();
  const inner = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const withoutTrailing = inner.endsWith('|') ? inner.slice(0, -1) : inner;
  return withoutTrailing.split('|').map((cell) => cell.trim());
}

function sectionBounds(lines, pattern) {
  const start = lines.findIndex((line) => pattern.test(line));
  if (start === -1) return undefined;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s/u.test(lines[index])) {
      end = index;
      break;
    }
  }
  return { start: start + 1, end };
}

/** Every Markdown table in a line range, as headers plus data rows. */
function tablesIn(lines, bounds) {
  const tables = [];
  if (!bounds) return tables;
  let index = bounds.start;
  while (index < bounds.end) {
    if (!lines[index].trim().startsWith('|')) {
      index += 1;
      continue;
    }
    const block = [];
    while (index < bounds.end && lines[index].trim().startsWith('|')) {
      block.push(lines[index]);
      index += 1;
    }
    if (block.length < 2 || !/^\|?[\s:|-]+\|?$/u.test(block[1].trim())) continue;
    const headers = splitCells(block[0]).map(normalizeHeader);
    const rows = block
      .slice(2)
      .map(splitCells)
      .filter((cells) => cells.some((cell) => cell !== ''));
    tables.push({ headers, rows });
  }
  return tables;
}

function recordsOf(tables, required) {
  const records = [];
  for (const table of tables) {
    if (!required.every((header) => table.headers.includes(header))) continue;
    for (const cells of table.rows) {
      const record = {};
      table.headers.forEach((header, index) => {
        record[header] = cells[index] ?? '';
      });
      records.push(record);
    }
  }
  return records;
}

/**
 * Reads the ledger document: the Ledger section (every table under it), the
 * Operator inputs table and the Sign-off table. Only IDs, refs and evidence
 * are read; a secret value is never expected and is flagged if it appears.
 */
export function parseLedger(markdown) {
  const lines = String(markdown).split(/\r?\n/u);
  const ledgerTables = tablesIn(lines, sectionBounds(lines, /^##\s+Ledger\b/iu));
  const operatorTables = tablesIn(lines, sectionBounds(lines, /^##\s+Operator inputs\b/iu));
  const signOffTables = tablesIn(lines, sectionBounds(lines, /^##\s+Sign-off\b/iu));
  const entries = recordsOf(ledgerTables, ['id', 'status']).map((record) => ({
    id: record.id ?? '',
    item: record.item ?? '',
    kind: record.kind ?? '',
    issuer: record.issuer ?? '',
    consumer: record.consumer ?? '',
    scope: record.scope ?? '',
    oldRef: record.oldref ?? '',
    newRef: record.newref ?? '',
    status: (record.status ?? '').trim().toLowerCase(),
    owner: record.owner ?? '',
    evidence: record.evidence ?? '',
    reason: record.reason ?? '',
  }));
  const operatorInputs = recordsOf(operatorTables, ['owner', 'status']).map((record) => ({
    input: record.input ?? '',
    neededFor: record.neededfor ?? '',
    where: record.whereitlives ?? '',
    owner: record.owner ?? '',
    status: record.status ?? '',
  }));
  const signOff = recordsOf(signOffTables, ['role']).map((record) => ({
    role: record.role ?? '',
    handle: record.handle ?? '',
    decision: record.decision ?? '',
    date: record.date ?? '',
  }));
  return { entries, operatorInputs, signOff, hasLedgerTable: ledgerTables.length > 0 };
}

/** A per-row verdict plus the counts the report and the check share. */
export function validateLedger(ledger) {
  const entries = ledger.entries.map((entry) => ({ ...entry, problems: entryProblems(entry) }));
  const byStatus = {};
  for (const status of Object.keys(LEDGER_STATUSES)) byStatus[status] = 0;
  let unknown = 0;
  for (const entry of entries) {
    if (Object.hasOwn(byStatus, entry.status)) byStatus[entry.status] += 1;
    else unknown += 1;
  }
  const terminal = entries.filter((entry) => LEDGER_STATUSES[entry.status]?.terminal);
  const blocked = entries.filter((entry) => entry.status === 'blocked');
  const open = entries.filter(
    (entry) =>
      LEDGER_STATUSES[entry.status] &&
      !LEDGER_STATUSES[entry.status].terminal &&
      entry.status !== 'blocked',
  );
  const invalid = entries.filter((entry) => entry.problems.length > 0);
  const operatorProblems = ledger.operatorInputs
    .filter((row) => /pending/iu.test(row.status) && isPlaceholder(row.owner))
    .map(
      (row) => 'operator input "' + (row.input || '(unnamed)') + '" is PENDING without an owner',
    );
  return {
    entries,
    byStatus,
    unknown,
    total: entries.length,
    terminal,
    blocked,
    open,
    invalid,
    operatorProblems,
  };
}

export async function checkKeyLedger(options, deps = {}) {
  const id = 'key-ledger';
  if (!options.ledger) {
    return pending(id, 'no ledger file was given', [
      'Copy docs/migration/wave9/key-ledger-template.md to the working ledger, fill it, and pass --ledger <path>.',
    ]);
  }
  let markdown;
  try {
    markdown = (deps.readLedger ?? ((path) => readFileSync(path, 'utf8')))(options.ledger);
  } catch (error) {
    return fail(
      id,
      'cannot read ' +
        options.ledger +
        ': ' +
        (error instanceof Error ? error.message : String(error)),
    );
  }
  const ledger = (deps.parseLedger ?? parseLedger)(markdown);
  if (!ledger.hasLedgerTable || ledger.entries.length === 0) {
    return fail(id, 'no ledger entries found in ' + options.ledger);
  }
  const report = (deps.validateLedger ?? validateLedger)(ledger);
  if (deps.context) deps.context.ledger = { ...ledger, report };
  const counts = {
    total: report.total,
    terminal: report.terminal.length,
    blocked: report.blocked.length,
    open: report.open.length,
    invalid: report.invalid.length,
    byStatus: report.byStatus,
  };
  if (report.invalid.length > 0 || report.operatorProblems.length > 0) {
    const problems = report.invalid.map(
      (entry) => (entry.id || '(no ID)') + ': ' + entry.problems.join('; '),
    );
    return fail(
      id,
      problems.concat(report.operatorProblems).slice(0, 5).join(' | ') +
        (problems.length + report.operatorProblems.length > 5 ? ' | ...' : ''),
      counts,
    );
  }
  if (report.terminal.length === report.total) {
    return pass(id, 'all ' + report.total + ' ledger entries are terminal with evidence', counts);
  }
  const remaining = [...report.blocked, ...report.open]
    .slice(0, 5)
    .map((entry) => entry.id + ' (' + entry.status + ')')
    .join(', ');
  return pending(
    id,
    report.terminal.length +
      ' of ' +
      report.total +
      ' entries are final; still open: ' +
      remaining +
      (report.blocked.length + report.open.length > 5 ? ', ...' : ''),
    [
      'Close every row as revoked, retired or not-applicable with evidence, or keep it blocked with an owner and a follow-up ticket.',
    ],
    counts,
  );
}

function markdownTable(headers, rows) {
  const line = (cells) =>
    '| ' + cells.map((cell) => String(cell ?? '').replaceAll('|', '\\|')).join(' | ') + ' |';
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n');
}

function displayEvidence(entry) {
  if (!entry.evidence) return '-';
  if (evidenceLooksSecret(entry.evidence)) return '[redacted: looks like a secret]';
  return entry.evidence;
}

function statusOf(results, id) {
  return results.find((result) => result.id === id);
}

function singleWriterStatement(scheduler, collector) {
  if (scheduler?.status === 'PASS') {
    const collectorLine =
      collector?.status === 'PASS'
        ? 'The collector is fresh under it: ' + collector.detail + '.'
        : 'The collector is not confirmed (' +
          (collector?.status ?? 'not run') +
          '): ' +
          (collector?.detail ?? 'no collector probe') +
          '.';
    return (
      'Live probe: exactly one scheduler session held ' +
      COLLECTOR_LOCK +
      ' and a second acquire was refused. ' +
      collectorLine
    );
  }
  if (scheduler?.status === 'FAIL') {
    return (
      'Live probe FAILED: ' +
      scheduler.detail +
      '. Do not claim a single writer or a single collector; a second writer is an incident.'
    );
  }
  return (
    'PENDING (Platform/release): no live probe ran, so this report makes NO claim that there is ' +
    'no duplicate scheduler or collector.'
  );
}

function testerSignOff(ledger) {
  const row = ledger.signOff.find((entry) => /tester/iu.test(entry.role));
  if (!row) return { row: undefined, subdomain: false, clients: false, signed: false };
  const subdomain = /\[x\]\s*subdomain/iu.test(row.decision);
  const clients = /\[x\]\s*clients/iu.test(row.decision);
  const signed = !isPlaceholder(row.handle) && subdomain && clients;
  return { row, subdomain, clients, signed };
}

/**
 * The handoff skeleton: everything the script can prove from the ledger and
 * the probes is filled in; everything a person must do stays PENDING with an
 * owner. It never states a single writer without a live probe result.
 */
export function buildHandoffReport({
  ledger,
  results = [],
  ledgerPath = '<ledger>',
  generatedAt = new Date().toISOString(),
}) {
  const report = ledger.report ?? validateLedger(ledger);
  const scheduler = statusOf(results, 'scheduler-writer');
  const collector = statusOf(results, 'collector-running');
  const signOff = testerSignOff(ledger);
  const lines = [];
  lines.push('# Wave 9 cutover handoff report');
  lines.push('');
  lines.push(
    '> Generated from ' +
      ledgerPath +
      ' by scripts/cutover/post-cutover.mjs at ' +
      generatedAt +
      '.',
  );
  lines.push(
    '> Ticket: [#80](https://github.com/The-Resonance-Team/ostia/issues/80). ' +
      'Never paste a secret here: identifiers, fingerprints and evidence links only.',
  );
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(
    markdownTable(
      ['Field', 'Value'],
      [
        ['Cutover window (UTC)', 'PENDING (cutover lead): from the cutover record'],
        ['Release SHA', 'PENDING (cutover lead): from the release manifest'],
        ['Workspace host', 'PENDING (cutover lead): redacted subdomain'],
        ['Ledger', ledgerPath],
        [
          'Ledger entries',
          report.total +
            ' (' +
            report.terminal.length +
            ' terminal, ' +
            report.blocked.length +
            ' blocked, ' +
            report.open.length +
            ' open, ' +
            report.invalid.length +
            ' with missing fields or evidence)',
        ],
        [
          'Scheduler writer',
          scheduler
            ? scheduler.status +
              ': ' +
              scheduler.detail +
              (scheduler.status === 'PENDING' ? ' - owner: Platform/release' : '')
            : 'PENDING (Platform/release): not run',
        ],
        [
          'Collector',
          collector
            ? collector.status +
              ': ' +
              collector.detail +
              (collector.status === 'PENDING' ? ' - owner: Platform/release' : '')
            : 'PENDING (Platform/release): not run',
        ],
        [
          'Tester sign-off',
          signOff.signed
            ? 'signed by ' + signOff.row.handle
            : 'PENDING (Tester): subdomain and clients',
        ],
      ],
    ),
  );
  lines.push('');
  lines.push('## Verification');
  lines.push('');
  lines.push('### Scheduler and collector');
  lines.push('');
  if (scheduler) lines.push('- ' + formatResult(scheduler));
  if (collector) lines.push('- ' + formatResult(collector));
  lines.push('');
  lines.push(singleWriterStatement(scheduler, collector));
  lines.push('');
  lines.push('### Pre-flight and smoke');
  lines.push('');
  lines.push(
    markdownTable(
      ['Check', 'Result', 'Owner'],
      [
        [
          'pre-flight (scripts/cutover/preflight.mjs) on the real environment',
          'PENDING',
          'Platform/release',
        ],
        ['smoke (scripts/cutover/smoke.mjs), all nine checks', 'PENDING', 'Platform/release'],
      ],
    ),
  );
  lines.push('');
  lines.push('## Runs');
  lines.push('');
  lines.push(
    'One row per Run. The smoke Flow Run is the only expected write; a Run without evidence is a discrepancy.',
  );
  lines.push('');
  lines.push(
    markdownTable(
      ['Run', 'Flow', 'Outcome', 'Upstream effect', 'Reconciled', 'Evidence', 'Owner'],
      [['PENDING', '-', '-', '-', '-', '-', 'Platform/release']],
    ),
  );
  lines.push('');
  lines.push('## Reconciled upstream effects');
  lines.push('');
  lines.push(
    markdownTable(
      ['Effect', 'Provider/account', 'Expected', 'Observed', 'Reconciled', 'Owner', 'Evidence'],
      [['PENDING', '-', '-', '-', '-', 'API/data', '-']],
    ),
  );
  lines.push('');
  lines.push('## Revoked grants');
  lines.push('');
  const revoked = report.entries.filter(
    (entry) =>
      (entry.status === 'revoked' || entry.status === 'retired') && entry.problems.length === 0,
  );
  if (revoked.length === 0) {
    lines.push('No ledger row is revoked or retired yet.');
    lines.push('');
    lines.push(
      'PENDING (Maintainer + Platform/release): revoke every old Hub key, MCP authorization and native Provider token at its issuer and record the evidence in the ledger.',
    );
  } else {
    lines.push(
      markdownTable(
        ['Ledger', 'Item', 'Issuer', 'Old ref', 'Status', 'Evidence'],
        revoked.map((entry) => [
          entry.id,
          entry.item,
          entry.issuer,
          entry.oldRef,
          entry.status,
          displayEvidence(entry),
        ]),
      ),
    );
  }
  lines.push('');
  lines.push('## Discrepancies and how they were handled');
  lines.push('');
  const discrepancies = [];
  for (const entry of report.entries) {
    if (entry.problems.length > 0) {
      discrepancies.push([
        'Ledger ' + (entry.id || '(no ID)'),
        entry.status || 'no status',
        entry.problems.join('; '),
        entry.owner || 'MISSING - assign an owner',
        'PENDING: fix the row or mark it not-applicable with a reason',
      ]);
    } else if (entry.status === 'blocked') {
      discrepancies.push([
        'Ledger ' + entry.id,
        entry.status,
        entry.reason || entry.evidence,
        entry.owner || 'MISSING - assign an owner',
        'PENDING: clear the blocker or open a follow-up ticket',
      ]);
    } else if (LEDGER_STATUSES[entry.status] && !LEDGER_STATUSES[entry.status].terminal) {
      discrepancies.push([
        'Ledger ' + entry.id,
        entry.status,
        'not final',
        entry.owner || 'MISSING - assign an owner',
        'PENDING: close it with evidence',
      ]);
    }
  }
  for (const problem of report.operatorProblems) {
    discrepancies.push([
      'Operator input',
      'pending',
      problem,
      'MISSING - assign an owner',
      'PENDING',
    ]);
  }
  lines.push(
    discrepancies.length > 0
      ? markdownTable(['Source', 'Status', 'Problem', 'Owner', 'Handling'], discrepancies)
      : 'None from the ledger.',
  );
  lines.push('');
  lines.push(
    markdownTable(
      ['Discrepancy found at cutover', 'How it was handled', 'Owner', 'Evidence'],
      [['PENDING', '-', 'Cutover lead', '-']],
    ),
  );
  lines.push('');
  lines.push('## Ledger');
  lines.push('');
  lines.push(
    markdownTable(
      ['Status', 'Count'],
      [
        ...Object.entries(report.byStatus).map(([status, count]) => [status, count]),
        ...(report.unknown > 0 ? [['unknown', report.unknown]] : []),
        ['**total**', report.total],
      ],
    ),
  );
  lines.push('');
  lines.push(
    markdownTable(
      ['ID', 'Item', 'Status', 'Final', 'Owner', 'Evidence'],
      report.entries.map((entry) => [
        entry.id,
        entry.item,
        entry.status || '-',
        LEDGER_STATUSES[entry.status]?.terminal ? 'yes' : 'no',
        entry.owner || 'MISSING',
        displayEvidence(entry),
      ]),
    ),
  );
  lines.push('');
  lines.push('## PENDING items and owners');
  lines.push('');
  const pendingItems = [];
  for (const entry of report.entries) {
    if (entry.problems.length > 0) {
      pendingItems.push(
        (entry.id || '(no ID)') +
          ': ' +
          entry.problems.join('; ') +
          ' - owner: ' +
          (entry.owner || 'MISSING'),
      );
    } else if (entry.status === 'blocked') {
      pendingItems.push(
        entry.id +
          ' (blocked): ' +
          (entry.reason || entry.evidence || 'no reason') +
          ' - owner: ' +
          (entry.owner || 'MISSING'),
      );
    } else if (LEDGER_STATUSES[entry.status] && !LEDGER_STATUSES[entry.status].terminal) {
      pendingItems.push(
        entry.id + ' (' + entry.status + ') - owner: ' + (entry.owner || 'MISSING'),
      );
    }
  }
  for (const row of ledger.operatorInputs) {
    if (/pending/iu.test(row.status)) {
      pendingItems.push(
        'Operator input "' +
          row.input +
          '": ' +
          row.status +
          ' - owner: ' +
          (row.owner || 'MISSING'),
      );
    }
  }
  if (scheduler?.status !== 'PASS') {
    pendingItems.push(
      'Live scheduler/collector probe: ' +
        (scheduler?.status ?? 'not run') +
        ' - owner: Platform/release',
    );
  }
  pendingItems.push('Real smoke on the real environment - owner: Platform/release');
  pendingItems.push(
    'Real key and credential revocation at each issuer - owner: Maintainer + Platform/release',
  );
  pendingItems.push('Tester sign-off of the subdomain and the clients - owner: Tester');
  for (const item of pendingItems) lines.push('- ' + item);
  lines.push('');
  lines.push('## Tester sign-off');
  lines.push('');
  lines.push(
    markdownTable(
      ['Surface', 'Decision', 'Tester', 'Date', 'Evidence'],
      [
        ['Subdomain', '[ ] accepted [ ] rejected', signOff.row?.handle || '', '', ''],
        [
          'Clients (every ledger row)',
          '[ ] accepted [ ] rejected',
          signOff.row?.handle || '',
          '',
          '',
        ],
      ],
    ),
  );
  lines.push('');
  lines.push('## Handoff checklist');
  lines.push('');
  lines.push(
    '- [ ] Every ledger entry is terminal with evidence, or blocked with an owner and a follow-up ticket.',
  );
  lines.push('- [ ] The live probe shows exactly one scheduler writer; no duplicate collector.');
  lines.push('- [ ] The collector is fresh under that writer.');
  lines.push('- [ ] Old credentials are revoked with issuer evidence.');
  lines.push('- [ ] Upstream effects are reconciled with zero unexplained differences.');
  lines.push('- [ ] The tester signed off the subdomain and the clients.');
  lines.push('- [ ] No PENDING item is without an owner.');
  lines.push('');
  return lines.join('\n');
}

export async function handoffReport(options, deps = {}) {
  const id = 'handoff-report';
  if (!options.ledger) {
    return pending(id, 'no ledger file was given', [
      'Pass --ledger <path> so the report can be built from the completed ledger.',
    ]);
  }
  if (!options.reportOut) {
    return pending(id, 'no report path was given', [
      'Pass --report-out docs/migration/wave9/cutover-report.md (or a private path) to write the skeleton.',
    ]);
  }
  try {
    let ledger = deps.context?.ledger;
    if (!ledger) {
      const markdown = (deps.readLedger ?? ((path) => readFileSync(path, 'utf8')))(options.ledger);
      ledger = (deps.parseLedger ?? parseLedger)(markdown);
      ledger.report = (deps.validateLedger ?? validateLedger)(ledger);
    }
    if (!ledger.hasLedgerTable || (ledger.entries?.length ?? 0) === 0) {
      return fail(id, 'no ledger entries found in ' + options.ledger);
    }
    if (existsSync(options.reportOut) && !options.force) {
      return fail(
        id,
        'refusing to overwrite ' + options.reportOut + '; pass --force to replace it',
      );
    }
    const markdown = (deps.buildReport ?? buildHandoffReport)({
      ledger,
      results: deps.context?.results ?? [],
      ledgerPath: options.ledger,
      generatedAt: deps.now ? new Date(deps.now()).toISOString() : new Date().toISOString(),
    });
    mkdirSync(dirname(options.reportOut), { recursive: true });
    writeFileSync(options.reportOut, markdown);
    return pass(id, 'wrote the handoff skeleton to ' + options.reportOut, {
      path: options.reportOut,
      bytes: Buffer.byteLength(markdown),
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export const STEPS = [
  { id: 'scheduler-writer', run: checkScheduler },
  { id: 'collector-running', run: checkCollectorRunning },
  { id: 'key-ledger', run: checkKeyLedger },
  { id: 'handoff-report', run: handoffReport },
];

/** Runs every step; one failure never hides the others. */
export async function runPostCutover(options, deps = {}) {
  const steps = deps.steps ?? STEPS;
  const context = {};
  const results = [];
  for (const step of steps) {
    let result;
    try {
      result = await step.run(options, { ...deps, context });
    } catch (error) {
      result = fail(step.id, error instanceof Error ? error.message : String(error));
    }
    results.push(result);
    context.results = results;
  }
  return results;
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const results = await runPostCutover(options);
    printResults(results, {
      json: options.json,
      strict: options.strict,
      event: 'cutover.post-cutover',
    });
    process.exit(exitCode(results, { strict: options.strict }));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}
