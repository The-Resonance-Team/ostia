#!/usr/bin/env bun
/**
 * Pure helpers for the bounded load test (load-test.mjs).
 *
 * They live apart from the harness so they can be tested without booting the
 * API: the harness imports the API's TypeScript, which needs the API
 * tsconfig.
 */

/**
 * Hard caps for one run on a shared developer machine.
 *
 * The machine has a history of OOM under load, so the harness refuses a run
 * above these instead of trusting an operator to remember.
 */
export const LIMITS = Object.freeze({
  workspaces: 50,
  onboardingConcurrency: 10,
  concurrency: 10,
  durationSeconds: 30,
  contention: 10,
});

export class UsageError extends Error {}

const FLAGS = {
  '--database-url': 'databaseUrl',
  '--workspaces': 'workspaces',
  '--onboarding-concurrency': 'onboardingConcurrency',
  '--concurrency': 'concurrency',
  '--duration-seconds': 'durationSeconds',
  '--contention': 'contention',
  '--out': 'out',
};

const NUMBERS = new Set([
  'workspaces',
  'onboardingConcurrency',
  'concurrency',
  'durationSeconds',
  'contention',
]);

export function parseLoadOptions(argv, env = process.env) {
  const options = {
    databaseUrl: env.DATABASE_URL,
    workspaces: 20,
    onboardingConcurrency: 5,
    concurrency: 5,
    durationSeconds: 15,
    contention: 5,
    out: undefined,
    keepDatabase: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--keep-database') {
      options.keepDatabase = true;
      continue;
    }
    if (argument === '--json') {
      options.json = true;
      continue;
    }
    const key = FLAGS[argument];
    if (!key) throw new UsageError('Unknown option ' + argument);
    const value = argv[index + 1];
    if (value === undefined) throw new UsageError('Missing value for ' + argument);
    options[key] = NUMBERS.has(key) ? Number(value) : value;
    index += 1;
  }
  if (!options.databaseUrl) {
    throw new UsageError('--database-url (or DATABASE_URL) is required');
  }
  for (const key of NUMBERS) {
    const value = options[key];
    if (!Number.isInteger(value) || value <= 0) {
      throw new UsageError(
        '--' + key.replace(/[A-Z]/gu, (c) => '-' + c.toLowerCase()) + ' must be a positive integer',
      );
    }
    if (value > LIMITS[key]) {
      throw new UsageError(
        '--' +
          key.replace(/[A-Z]/gu, (c) => '-' + c.toLowerCase()) +
          ' is capped at ' +
          LIMITS[key] +
          ' on this machine',
      );
    }
  }
  return options;
}

function round(value) {
  return Math.round(value * 10) / 10;
}

/** Nearest-rank percentiles; an empty sample has null statistics. */
export function summarizeLatencies(values) {
  if (values.length === 0) {
    return { count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null };
  }
  const sorted = [...values].sort((left, right) => left - right);
  const at = (percent) => {
    const rank = Math.ceil((percent / 100) * sorted.length);
    return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
  };
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return {
    count: sorted.length,
    meanMs: round(mean),
    p50Ms: round(at(50)),
    p95Ms: round(at(95)),
    p99Ms: round(at(99)),
    maxMs: round(sorted[sorted.length - 1]),
  };
}

/** Turns the measured report into the bottlenecks the run actually shows. */
export function rankBottlenecks(report) {
  const notes = [];
  const endpoints = Object.entries(report.requests.byEndpoint);
  if (endpoints.length > 0) {
    const [name, stats] = endpoints.sort(([, left], [, right]) => right.p95Ms - left.p95Ms)[0];
    notes.push(
      'Slowest endpoint ' +
        name +
        ': p95 ' +
        stats.p95Ms +
        ' ms over ' +
        stats.count +
        ' request(s).',
    );
  }
  if (report.onboarding.count > 1 && report.onboarding.p95Ms > 2 * report.onboarding.p50Ms) {
    notes.push(
      'Onboarding tail (p95 ' +
        report.onboarding.p95Ms +
        ' ms) is more than twice its median (' +
        report.onboarding.p50Ms +
        ' ms): a shared lock or index is the serialization point.',
    );
  }
  const contention = report.contendedOnboarding;
  if (contention && report.onboarding.p50Ms && contention.wallMs > 4 * report.onboarding.p50Ms) {
    notes.push(
      'Five concurrent onboard calls for one identity took ' +
        contention.wallMs +
        ' ms (' +
        Math.round(contention.wallMs / report.onboarding.p50Ms) +
        'x one call): same-identity calls serialize on pg_advisory_xact_lock by design.',
    );
  }
  if (report.requests.errors > 0) {
    notes.push(report.requests.errors + ' request(s) failed; see the status counts.');
  }
  return notes;
}
