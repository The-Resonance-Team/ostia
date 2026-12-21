#!/usr/bin/env bun
/**
 * Post-launch verification and handoff for the Ostia launch.
 *
 * This runs after the runbook's steps, on the real launch environment:
 *
 *   1. scheduler-writer: the same advisory-lock probe as the pre-flight, now
 *      with --expect one. Exactly one session must hold the collector writer
 *      lock and a second acquire must be refused. This is the only source of a
 *      "no duplicate scheduler" claim: without a live probe the script never
 *      says it.
 *   2. collector-running: the collector under that writer has a recent run in
 *      collector_runs (read inside each Workspace's tenant context).
 *   3. handoff-report: writes the handoff report skeleton from the probes,
 *      with the smoke result, discrepancies and tester sign-off sections.
 *
 * Usage:
 *   bun scripts/cutover/post-cutover.mjs \
 *     --database-url "$DATABASE_URL" \
 *     --report-out .scratch/launch-report.md
 *
 * Secrets come from flags or DATABASE_URL; they are never printed. Real smoke
 * on the real environment and the tester sign-off stay PENDING with an owner
 * until a person does them. There is no key ledger: the Hub held no state or
 * keys, so every key is issued fresh in Ostia.
 */
import { SQL } from 'bun';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  COLLECTOR_LOCK,
  UsageError,
  exitCode,
  fail,
  parseFlags,
  pass,
  pending,
  printResults,
} from './lib.mjs';
import { checkSchedulerWriter } from './preflight.mjs';
import { scheduleState } from './smoke.mjs';

const FLAGS = {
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

function probeLine(result) {
  if (!result) return 'PENDING (Platform/release): not run';
  return (
    result.status +
    ': ' +
    result.detail +
    (result.status === 'PENDING' ? ' - owner: Platform/release' : '')
  );
}

/**
 * The handoff skeleton: everything the script can prove from the probes is
 * filled in; everything a person must do stays PENDING with an owner. It never
 * states a single writer without a live probe result.
 */
export function buildHandoffReport({ results = [], generatedAt = new Date().toISOString() }) {
  const scheduler = statusOf(results, 'scheduler-writer');
  const collector = statusOf(results, 'collector-running');
  const lines = [
    '# Ostia launch handoff report',
    '',
    '> Generated by scripts/cutover/post-cutover.mjs at ' + generatedAt + '.',
    '> Ticket: [#80](https://github.com/The-Resonance-Team/ostia/issues/80). ' +
      'Never paste a secret here: identifiers, fingerprints and evidence links only.',
    '',
    '## Summary',
    '',
    '| Field | Value |',
    '| --- | --- |',
    '| Launch window (UTC) | PENDING (launch lead): from the launch record |',
    '| Release SHA | PENDING (launch lead): from the release manifest |',
    '| Workspace host | PENDING (launch lead): redacted subdomain |',
    '| Scheduler writer | ' + probeLine(scheduler) + ' |',
    '| Collector | ' + probeLine(collector) + ' |',
    '',
    '## Single writer',
    '',
    singleWriterStatement(scheduler, collector),
    '',
    '## Pending',
    '',
  ];
  if (scheduler?.status !== 'PASS') {
    lines.push(
      '- Live scheduler/collector probe: ' +
        (scheduler?.status ?? 'not run') +
        ' - owner: Platform/release',
    );
  }
  lines.push('- Real smoke on the real environment - owner: Platform/release');
  lines.push('- Tester sign-off of the subdomain and the clients - owner: Tester');
  lines.push(
    '',
    '## Tester sign-off',
    '',
    '| Surface | Decision | Tester | Date | Evidence |',
    '| --- | --- | --- | --- | --- |',
    '| Subdomain | [ ] accepted [ ] rejected | | | |',
    '| Clients | [ ] accepted [ ] rejected | | | |',
    '',
    '## Handoff checklist',
    '',
    '- [ ] The live probe shows exactly one scheduler writer; no duplicate collector.',
    '- [ ] The collector is fresh under that writer.',
    '- [ ] Smoke passed in order on the real environment.',
    '- [ ] The tester signed off the subdomain and the clients.',
    '- [ ] No PENDING item is without an owner.',
    '',
  );
  return lines.join('\n');
}

export async function handoffReport(options, deps = {}) {
  const id = 'handoff-report';
  if (!options.reportOut) {
    return pending(id, 'no report path was given', [
      'Pass --report-out <path> (a private path, not the repository) to write the skeleton.',
    ]);
  }
  try {
    if (existsSync(options.reportOut) && !options.force) {
      return fail(
        id,
        'refusing to overwrite ' + options.reportOut + '; pass --force to replace it',
      );
    }
    const markdown = (deps.buildReport ?? buildHandoffReport)({
      results: deps.context?.results ?? [],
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
      event: 'cutover.post-launch',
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
