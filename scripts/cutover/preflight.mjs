#!/usr/bin/env bun
/**
 * Wave 9.2 pre-flight for the Hub to Ostia cutover.
 *
 * Four checks, each printing one line and all ending in a verdict:
 *
 *   1. backup-snapshot: take a fresh logical snapshot (pg_dump) and prove it
 *      is readable. A snapshot is never overwritten and the database URL is
 *      passed to pg_dump through the libpq environment, never as an argument.
 *   2. counts-checksum: fingerprint every table (count plus a row-text
 *      checksum) inside each Workspace tenant context, compare it with a
 *      recorded baseline and, with --verify-restore, restore the snapshot into
 *      a scratch database and compare again.
 *   3. client-readiness: /health, /ready and /version answer, and with a
 *      session cookie the tester's Workspace resolves on its subdomain.
 *   4. scheduler-writer: the collector advisory lock has exactly one holder
 *      when a writer is expected, none before the handoff, and the mechanism
 *      refuses a second writer.
 *
 * Usage:
 *   bun scripts/cutover/preflight.mjs --database-url "$DATABASE_URL" \
 *     --snapshot-dir .scratch/cutover-preflight --record-baseline \
 *     --base-url "$OSTIA_API_URL" --workspace-host "$WORKSPACE_HOST" \
 *     --session-cookie "$COOKIE" --expect none
 *
 * Secrets come from flags or from DATABASE_URL, OSTIA_API_URL,
 * OSTIA_SMOKE_SESSION_COOKIE and OSTIA_SMOKE_WORKSPACE_HOST; they are never
 * printed. Checks that need staging or a real credential report PENDING with
 * the exact steps that enable them.
 */
import { SQL } from 'bun';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  COUNT_COLLECTOR_LOCK_HOLDERS,
  COLLECTOR_LOCK,
  RELEASE_COLLECTOR_LOCK,
  TRY_COLLECTOR_LOCK,
  UsageError,
  databaseName,
  fail,
  httpExchange,
  parseFlags,
  parseJsonBody,
  pass,
  pending,
  postgresEnvironment,
  printResults,
  exitCode,
  safeUrl,
} from './lib.mjs';

const FLAGS = {
  '--database-url': { key: 'databaseUrl' },
  '--snapshot-dir': { key: 'snapshotDir' },
  '--baseline': { key: 'baseline' },
  '--record-baseline': { key: 'recordBaseline' },
  '--verify-restore': { key: 'verifyRestore', boolean: true },
  '--workspace-slug': { key: 'workspaceSlug' },
  '--base-url': { key: 'baseUrl' },
  '--workspace-host': { key: 'workspaceHost' },
  '--session-cookie': { key: 'sessionCookie' },
  '--expected-sha': { key: 'expectedSha' },
  '--expect': { key: 'expect' },
  '--timeout-ms': { key: 'timeoutMs' },
  '--json': { key: 'json', boolean: true },
  '--strict': { key: 'strict', boolean: true },
};

export function parseArguments(argv, env = process.env) {
  const options = parseFlags(argv, FLAGS, {
    databaseUrl: env.DATABASE_URL,
    baseUrl: env.OSTIA_API_URL,
    workspaceHost: env.OSTIA_SMOKE_WORKSPACE_HOST,
    sessionCookie: env.OSTIA_SMOKE_SESSION_COOKIE,
    snapshotDir: '.scratch/cutover-preflight',
    expect: 'none',
    timeoutMs: '10000',
    json: false,
    strict: false,
    verifyRestore: false,
  });
  if (options.expect !== 'none' && options.expect !== 'one') {
    throw new UsageError('--expect must be none or one');
  }
  const timeout = Number(options.timeoutMs);
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new UsageError('--timeout-ms must be a positive integer');
  }
  options.timeoutMs = timeout;
  return options;
}

/** A collision-free snapshot name: database, UTC timestamp and process id. */
export function snapshotName(database, now = new Date(), pid = process.pid) {
  const stamp = now
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');
  return 'ostia-' + database + '-' + stamp + '-' + pid + '.dump';
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Runs one child process without a shell and captures its output. */
export function runCommand(name, args, env = process.env) {
  const process = Bun.spawnSync({
    cmd: [name, ...args],
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: process.exitCode ?? 1,
    stdout: process.stdout.toString(),
    stderr: process.stderr.toString(),
  };
}

function lastLine(text) {
  const lines = text.trim().split('\n').filter(Boolean);
  return lines.at(-1) ?? '';
}

/**
 * Takes a fresh custom-format snapshot and lists it back.
 *
 * The URL never enters the command line: pg_dump reads PGHOST/PGPORT/PGUSER/
 * PGPASSWORD/PGDATABASE from the environment instead.
 */
export function dumpDatabase({ databaseUrl, file, workspaceId }) {
  if (existsSync(file)) throw new Error('refusing to overwrite an existing snapshot: ' + file);
  const environment = postgresEnvironment(databaseUrl);
  const args = ['--format=custom', '--file', file];
  if (workspaceId) {
    // The table owner is subject to FORCE row-level security, so a dump must
    // run inside the tenant context and ask pg_dump to dump what it can see.
    environment.PGOPTIONS = '-c app.workspace_id=' + workspaceId;
    args.push('--enable-row-security');
  }
  const dump = runCommand('pg_dump', args, environment);
  if (dump.exitCode !== 0) {
    throw new Error(
      'pg_dump failed: ' +
        lastLine(dump.stderr) +
        (workspaceId
          ? ''
          : ' (pass --workspace-slug for a tenant-scoped snapshot when row security is enabled)'),
    );
  }
  const list = runCommand('pg_restore', ['--list', file], environment);
  if (list.exitCode !== 0) {
    throw new Error('pg_restore cannot read the snapshot: ' + lastLine(list.stderr));
  }
  const entries = list.stdout.split('\n').filter((line) => /^\d+; /u.test(line)).length;
  return { bytes: statSync(file).size, sha256: sha256File(file), entries };
}

/** The id of one Workspace, for the tenant-scoped dump and restore. */
export async function resolveWorkspaceId(databaseUrl, slug) {
  const sql = new SQL(databaseUrl, { max: 1 });
  try {
    const rows = await sql.unsafe('SELECT id FROM workspaces WHERE slug = $1', [slug]);
    return rows[0]?.id;
  } finally {
    await sql.close();
  }
}

export async function checkBackupSnapshot(options, deps = {}) {
  const id = 'backup-snapshot';
  if (!options.databaseUrl) {
    return pending(id, 'no database URL was given', [
      'Pass --database-url (or DATABASE_URL) for the target database.',
    ]);
  }
  try {
    mkdirSync(options.snapshotDir, { recursive: true });
    const database = databaseName(options.databaseUrl);
    const file = join(options.snapshotDir, snapshotName(database));
    const dump = deps.dump ?? dumpDatabase;
    const resolve = deps.resolveWorkspaceId ?? resolveWorkspaceId;
    let workspaceId;
    if (options.workspaceSlug) {
      workspaceId = await resolve(options.databaseUrl, options.workspaceSlug);
      if (!workspaceId) {
        return fail(id, 'Workspace ' + options.workspaceSlug + ' was not found in the target');
      }
    }
    const info = await dump({ databaseUrl: options.databaseUrl, file, workspaceId });
    const metadata = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      database,
      file: basename(file),
      bytes: info.bytes,
      sha256: 'sha256:' + info.sha256,
      entries: info.entries,
    };
    writeFileSync(file.replace(/\.dump$/u, '.json'), JSON.stringify(metadata, null, 2) + '\n');
    if (deps.context) deps.context.snapshot = { file, metadata };
    return pass(
      id,
      'fresh backup ' +
        metadata.file +
        ': ' +
        info.bytes +
        ' bytes, sha256:' +
        info.sha256.slice(0, 12) +
        '..., ' +
        info.entries +
        ' entries',
      {
        file: metadata.file,
        bytes: info.bytes,
        sha256: metadata.sha256,
        entries: info.entries,
      },
    );
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

/** Quotes one table name for a fingerprint query. */
export function quoteIdentifier(name) {
  return '"' + name.replaceAll('"', '""') + '"';
}

export async function fingerprintTables(tx, tables) {
  const result = {};
  for (const table of tables) {
    const rows = await tx.unsafe(
      'SELECT count(*)::int AS count, coalesce(md5(string_agg(line, $1 ORDER BY line)), $2) AS checksum' +
        ' FROM (SELECT t::text AS line FROM ' +
        quoteIdentifier(table) +
        ' t) s',
      ['|', ''],
    );
    result[table] = rows[0] ?? { count: 0, checksum: '' };
  }
  return result;
}

/**
 * Counts and checksums every table once per Workspace.
 *
 * The checksum covers each row's full text form in sorted order, so a changed
 * value, a duplicated row or a lost row changes it and physical order does
 * not. Every read runs inside the app.workspace_id transaction the row-level
 * security policies require, so the fingerprint is what that tenant sees.
 */
export async function fingerprintDatabase(databaseUrl, deps = {}) {
  const sql = deps.sql ?? new SQL(databaseUrl, { max: 1 });
  const close = deps.sql ? false : true;
  try {
    let workspaces;
    try {
      workspaces = await sql.unsafe('SELECT id, slug FROM workspaces ORDER BY slug');
    } catch (error) {
      throw new Error(
        'the target has no Workspace schema (run the migration job first): ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    const tables = (
      await sql.unsafe(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
      )
    ).map((row) => row.tablename);
    const fingerprint = {};
    for (const workspace of workspaces) {
      await sql.begin(async (tx) => {
        await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspace.id]);
        Object.assign(
          fingerprint,
          prefixKeys(workspace.slug + '/', await fingerprintTables(tx, tables)),
        );
      });
    }
    if (workspaces.length === 0) {
      Object.assign(fingerprint, prefixKeys('(global)/', await fingerprintTables(sql, tables)));
    }
    return {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      database: databaseName(databaseUrl),
      tables: tables.length,
      workspaces: workspaces.map((workspace) => workspace.slug),
      fingerprint,
    };
  } finally {
    if (close) await sql.close();
  }
}

function prefixKeys(prefix, values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [prefix + key, value]));
}

export function loadFingerprint(path) {
  const parsed = JSON.parse(readFileSync(path, 'utf8'));
  const fingerprint = parsed?.fingerprint ?? parsed;
  if (!fingerprint || typeof fingerprint !== 'object' || Array.isArray(fingerprint)) {
    throw new Error(path + ' is not a fingerprint file');
  }
  for (const [key, value] of Object.entries(fingerprint)) {
    if (typeof value?.count !== 'number' || typeof value?.checksum !== 'string') {
      throw new Error(path + ' has an invalid entry for ' + key);
    }
  }
  return fingerprint;
}

/** Keys whose count or checksum changed between two fingerprints. */
export function diffFingerprints(before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys
    .filter(
      (key) =>
        before[key]?.count !== after[key]?.count || before[key]?.checksum !== after[key]?.checksum,
    )
    .map((key) => ({ key, before: before[key] ?? null, after: after[key] ?? null }));
}

function withDatabase(databaseUrl, name) {
  const url = new URL(databaseUrl);
  url.pathname = '/' + name;
  return url.toString();
}

/**
 * Restores a snapshot into a throwaway database and returns its fingerprint.
 *
 * The beta target has one Workspace, so the restore session sets that
 * Workspace's app.workspace_id and enables row security: the table owner is
 * subject to FORCE row-level security, exactly as the Wave 7 rehearsal found.
 */
export async function restoreIntoScratch(databaseUrl, dumpFile, workspaceSlug, deps = {}) {
  if (!workspaceSlug) {
    throw new UsageError('--verify-restore needs --workspace-slug (one Workspace beta target)');
  }
  if (!dumpFile) throw new Error('--verify-restore needs a snapshot from the backup check');
  const run = deps.run ?? runCommand;
  const database = databaseName(databaseUrl);
  const scratch =
    database + '_preflight_' + process.pid + '_' + Math.random().toString(36).slice(2, 8);
  const admin = new SQL(databaseUrl, { max: 1 });
  let workspaceId;
  try {
    const rows = await admin.unsafe('SELECT id FROM workspaces WHERE slug = $1', [workspaceSlug]);
    workspaceId = rows[0]?.id;
  } finally {
    await admin.close();
  }
  if (!workspaceId) throw new Error('Workspace ' + workspaceSlug + ' was not found in the target');
  const creator = new SQL(databaseUrl, { max: 1 });
  try {
    await creator.unsafe('CREATE DATABASE "' + scratch + '"');
  } finally {
    await creator.close();
  }
  const environment = postgresEnvironment(databaseUrl);
  environment.PGOPTIONS = '-c app.workspace_id=' + workspaceId;
  try {
    const restore = run(
      'pg_restore',
      ['--dbname', scratch, '--no-owner', '--no-acl', '--enable-row-security', dumpFile],
      environment,
    );
    if (restore.exitCode !== 0) {
      throw new Error('pg_restore failed: ' + lastLine(restore.stderr));
    }
    return await fingerprintDatabase(withDatabase(databaseUrl, scratch));
  } finally {
    const dropper = new SQL(databaseUrl, { max: 1 });
    try {
      await dropper.unsafe('DROP DATABASE IF EXISTS "' + scratch + '" WITH (FORCE)');
    } finally {
      await dropper.close();
    }
  }
}

export async function checkCountsChecksum(options, deps = {}) {
  const id = 'counts-checksum';
  if (!options.databaseUrl) {
    return pending(id, 'no database URL was given', [
      'Pass --database-url (or DATABASE_URL) for the target database.',
    ]);
  }
  const fingerprint = deps.fingerprint ?? fingerprintDatabase;
  try {
    const current = await fingerprint(options.databaseUrl);
    const counts = Object.keys(current.fingerprint).length;
    if (options.baseline) {
      const baseline = loadFingerprint(options.baseline);
      const differences = diffFingerprints(baseline, current.fingerprint);
      if (differences.length > 0) {
        return fail(
          id,
          differences.length +
            ' table fingerprint(s) differ from ' +
            basename(options.baseline) +
            ': ' +
            differences
              .slice(0, 5)
              .map(({ key }) => key)
              .join(', ') +
            (differences.length > 5 ? ', ...' : ''),
          { differences },
        );
      }
    } else {
      mkdirSync(options.snapshotDir, { recursive: true });
      const target =
        options.recordBaseline ??
        join(
          options.snapshotDir,
          'fingerprint-' + new Date().toISOString().replace(/[:.]/gu, '-') + '.json',
        );
      writeFileSync(target, JSON.stringify(current, null, 2) + '\n');
      const restored = options.verifyRestore ? await verifyRestore(options, deps) : undefined;
      if (restored && restored.differences.length > 0) {
        return fail(
          id,
          'the restored snapshot differs in ' + restored.differences.length + ' table(s)',
          restored,
        );
      }
      return pass(
        id,
        counts +
          ' table fingerprint(s) recorded in ' +
          target +
          (restored
            ? '; the restored snapshot matches'
            : '; pass --baseline to reconcile next run'),
        { fingerprint: target, tables: counts, ...(restored ? { restore: 'matches' } : {}) },
      );
    }
    if (options.verifyRestore) {
      const restored = await verifyRestore(options, deps);
      if (restored.differences.length > 0) {
        return fail(
          id,
          'the restored snapshot differs in ' + restored.differences.length + ' table(s)',
          restored,
        );
      }
      return pass(
        id,
        counts + ' table fingerprint(s) match the baseline and the restored snapshot',
        {
          tables: counts,
          restore: 'matches',
        },
      );
    }
    return pass(id, counts + ' table fingerprint(s) match the baseline', { tables: counts });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

async function verifyRestore(options, deps) {
  const snapshot = deps.context?.snapshot;
  if (!snapshot) throw new Error('--verify-restore needs the backup check to run first');
  if (!options.workspaceSlug) {
    throw new UsageError('--verify-restore needs --workspace-slug (one Workspace beta target)');
  }
  const restore = deps.restore ?? restoreIntoScratch;
  const restored = await restore(options.databaseUrl, snapshot.file, options.workspaceSlug, deps);
  const current = await (deps.fingerprint ?? fingerprintDatabase)(options.databaseUrl);
  // The dump is tenant-scoped (row security), so only this Workspace's keys
  // are comparable after a restore.
  const prefix = options.workspaceSlug + '/';
  const only = (fingerprint) =>
    Object.fromEntries(Object.entries(fingerprint).filter(([key]) => key.startsWith(prefix)));
  return { differences: diffFingerprints(only(current.fingerprint), only(restored.fingerprint)) };
}

export async function checkClientReadiness(options, deps = {}) {
  const id = 'client-readiness';
  if (!options.baseUrl) {
    return pending(id, 'no API URL was given', [
      'Pass --base-url (or OSTIA_API_URL) for the deployed Ostia API.',
      'After the tester signs in, pass --workspace-host and --session-cookie to check the session.',
    ]);
  }
  const exchange = deps.exchange ?? httpExchange;
  try {
    const host = options.workspaceHost ?? new URL(options.baseUrl).host;
    const health = await exchange(new URL('/health', options.baseUrl), {
      headers: { host },
      timeoutMs: options.timeoutMs,
    });
    const healthBody = parseJsonBody(health);
    if (health.status !== 200 || healthBody?.status !== 'ok') {
      return fail(id, '/health answered ' + health.status + ': ' + health.body.slice(0, 200));
    }
    const ready = await exchange(new URL('/ready', options.baseUrl), {
      headers: { host },
      timeoutMs: options.timeoutMs,
    });
    const readyBody = parseJsonBody(ready);
    if (ready.status !== 200 || readyBody?.status !== 'ok') {
      return fail(id, '/ready answered ' + ready.status + ': ' + ready.body.slice(0, 200));
    }
    const version = await exchange(new URL('/version', options.baseUrl), {
      headers: { host },
      timeoutMs: options.timeoutMs,
    });
    const versionBody = parseJsonBody(version);
    if (version.status !== 200) {
      return fail(id, '/version answered ' + version.status);
    }
    if (options.expectedSha && versionBody?.sha !== options.expectedSha) {
      return fail(
        id,
        '/version reports ' + String(versionBody?.sha) + ', expected ' + options.expectedSha,
      );
    }
    const checks = (readyBody.checks ?? []).map((check) => check.name + ':' + check.state);
    if (options.workspaceHost && options.sessionCookie) {
      const current = await exchange(new URL('/workspace/current', options.baseUrl), {
        headers: { host: options.workspaceHost, cookie: options.sessionCookie },
        timeoutMs: options.timeoutMs,
      });
      const body = parseJsonBody(current);
      if (current.status !== 200) {
        return fail(id, '/workspace/current answered ' + current.status + ' on the subdomain');
      }
      if (options.workspaceSlug && body?.workspace?.slug !== options.workspaceSlug) {
        return fail(
          id,
          'the session resolves ' +
            String(body?.workspace?.slug) +
            ', expected ' +
            options.workspaceSlug,
        );
      }
      return pass(id, 'API ready and the session resolves ' + body.workspace.slug, {
        baseUrl: safeUrl(options.baseUrl),
        version: versionBody.version,
        sha: versionBody.sha,
        checks,
        workspace: body.workspace.slug,
        role: body.principal?.role,
      });
    }
    if (options.workspaceHost) {
      return pending(id, 'the API is ready, but the tester session was not checked', [
        'Sign in on the Workspace subdomain and pass --session-cookie with the host-only cookie.',
      ]);
    }
    return pass(id, 'API ready at ' + safeUrl(options.baseUrl) + ' (' + checks.join(', ') + ')', {
      baseUrl: safeUrl(options.baseUrl),
      version: versionBody.version,
      sha: versionBody.sha,
      checks,
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

/**
 * Exactly one holder of the collector lock when a writer is expected.
 *
 * With --expect none the lock must be free (before the scheduler handoff);
 * with --expect one the Ostia scheduler must hold it and a second acquire
 * must be refused. A probe that acquires the lock proves the mechanism and
 * then releases it, so a failed check never leaves a lock behind.
 */
export async function checkSchedulerWriter(options, deps = {}) {
  const id = 'scheduler-writer';
  if (!options.databaseUrl) {
    return pending(id, 'no database URL was given', [
      'Pass --database-url (or DATABASE_URL) to probe the collector advisory lock.',
    ]);
  }
  const sql = deps.sql ?? new SQL(options.databaseUrl, { max: 1 });
  const close = deps.sql ? false : true;
  try {
    const holders = async () =>
      Number((await sql.unsafe(COUNT_COLLECTOR_LOCK_HOLDERS))[0]?.holders ?? 0);
    const before = await holders();
    if (before > 1) {
      return fail(
        id,
        'double writer: ' + before + ' sessions hold ' + COLLECTOR_LOCK + ' (an incident)',
        { holders: before },
      );
    }
    if (options.expect === 'one') {
      if (before !== 1) {
        return fail(
          id,
          'no session holds ' + COLLECTOR_LOCK + '; the Ostia scheduler is not running',
          { holders: before },
        );
      }
      const probe = await sql.unsafe(TRY_COLLECTOR_LOCK);
      const acquired = probe[0]?.acquired === true;
      if (acquired) await sql.unsafe(RELEASE_COLLECTOR_LOCK);
      if (acquired) {
        return fail(id, 'a second writer acquired the lock while one held it');
      }
      return pass(id, 'exactly one scheduler holds ' + COLLECTOR_LOCK, { holders: before });
    }
    if (before === 1) {
      return fail(id, 'a writer holds ' + COLLECTOR_LOCK + ', expected none before the handoff', {
        holders: before,
      });
    }
    const probe = await sql.unsafe(TRY_COLLECTOR_LOCK);
    const acquired = probe[0]?.acquired === true;
    if (!acquired) {
      return fail(id, 'the lock is held but no holder is visible; retry from a fresh session');
    }
    const during = await holders();
    await sql.unsafe(RELEASE_COLLECTOR_LOCK);
    if (during !== 1) {
      return fail(id, 'the contention probe saw ' + during + ' holder(s), expected exactly 1');
    }
    return pass(id, 'no writer holds ' + COLLECTOR_LOCK + '; the probe acquired and released it', {
      holders: 0,
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  } finally {
    if (close) await sql.close();
  }
}

export const CHECKS = [
  checkBackupSnapshot,
  checkCountsChecksum,
  checkClientReadiness,
  checkSchedulerWriter,
];

/** Runs every check; one failure never hides the others. */
export async function runPreflight(options, deps = {}) {
  const checks = deps.checks ?? CHECKS;
  const context = {};
  const results = [];
  for (const check of checks) {
    results.push(await check(options, { ...deps, context }));
  }
  return results;
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const results = await runPreflight(options);
    printResults(results, {
      json: options.json,
      strict: options.strict,
      event: 'cutover.preflight',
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
