import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/**
 * One HTTP exchange with an explicit Host header; redirects are not followed.
 *
 * Used instead of fetch where the deployment routes by Host (tenant
 * subdomains) or where a redirect is the evidence, and where a timeout must
 * fail the check instead of hanging it.
 */
export function httpExchange(url, { method = 'GET', headers = {}, body, timeoutMs = 10_000 } = {}) {
  const target = new URL(url);
  const library = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = library(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: target.pathname + target.search,
        method,
        headers: {
          host: target.host,
          ...headers,
          ...(body !== undefined ? { 'content-length': Buffer.byteLength(body) } : {}),
        },
        timeout: timeoutMs,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    request.on('timeout', () => request.destroy(new Error('timed out after ' + timeoutMs + 'ms')));
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

/** The JSON body, or undefined when the response is not JSON. */
export function parseJsonBody(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return undefined;
  }
}

/** The request id the API and proxy log, for evidence. */
export function requestIdOf(headers) {
  const value = headers['x-request-id'];
  return Array.isArray(value) ? value[0] : value;
}

/** The first Set-Cookie pair (name=value), for a session or identity cookie. */
export function cookieOf(headers) {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list[0]?.split(';')[0];
}

/**
 * Shared helpers for the Wave 9 cutover scripts.
 *
 * The pre-flight and smoke scripts report the same way: one result per check
 * with a PASS, FAIL or PENDING status, and a final verdict. A PENDING result
 * names the exact steps that enable it and is never counted as a pass. The
 * helpers here also keep a database URL out of a child process's argument list
 * and probe the collector writer lock the same way in both scripts.
 */

/** One check's outcome. evidence holds redacted, durable facts only. */
export function pass(id, detail, evidence) {
  return { id, status: 'PASS', detail, ...(evidence ? { evidence } : {}) };
}

export function fail(id, detail, evidence) {
  return { id, status: 'FAIL', detail, ...(evidence ? { evidence } : {}) };
}

export function pending(id, detail, steps, evidence) {
  return { id, status: 'PENDING', detail, steps: steps ?? [], ...(evidence ? { evidence } : {}) };
}

export function skip(id, detail) {
  return { id, status: 'SKIP', detail };
}

export function summarize(results) {
  const count = (status) => results.filter((result) => result.status === status).length;
  return {
    passed: count('PASS'),
    pending: count('PENDING'),
    failed: count('FAIL'),
    skipped: count('SKIP'),
    total: results.length,
  };
}

/**
 * PASS when nothing failed and nothing is pending; PENDING when only pending
 * checks remain (a strict run turns those into a failure); FAIL otherwise.
 */
export function verdict(results, { strict = false } = {}) {
  const counts = summarize(results);
  if (counts.failed > 0) return 'FAIL';
  if (counts.pending > 0 && strict) return 'FAIL';
  if (counts.pending > 0) return 'PENDING';
  return 'PASS';
}

/** 0 for a pass or an accepted pending, 1 for a failure, 2 for a usage error. */
export function exitCode(results, options = {}) {
  return verdict(results, options) === 'FAIL' ? 1 : 0;
}

/** One line per result: `[PASS] 1. login-subdomain: detail`. */
export function formatResult(result, order) {
  const prefix = order === undefined ? '' : order + '. ';
  const line = '[' + result.status + '] ' + prefix + result.id + ': ' + result.detail;
  const steps = (result.steps ?? []).map((step) => '\n    - ' + step).join('');
  return line + steps;
}

export function printResults(
  results,
  { json = false, strict = false, event = 'cutover.summary' } = {},
) {
  if (json) {
    console.log(
      JSON.stringify({
        event,
        verdict: verdict(results, { strict }),
        results,
        summary: summarize(results),
      }),
    );
    return;
  }
  results.forEach((result, index) => console.log(formatResult(result, index + 1)));
  const counts = summarize(results);
  console.log(
    'verdict: ' +
      verdict(results, { strict }) +
      ' (' +
      counts.passed +
      ' passed, ' +
      counts.pending +
      ' pending, ' +
      counts.failed +
      ' failed)',
  );
}

/**
 * Parses `--flag value` and boolean flags against a spec.
 *
 * spec maps each flag to { key, boolean }. A value flag without its value is a
 * usage error; an unknown flag is a usage error. Defaults stay undefined so a
 * missing secret is never silently filled in.
 */
export function parseFlags(argv, spec, defaults = {}) {
  const options = { ...defaults };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const equals = argument.indexOf('=');
    const name = equals === -1 ? argument : argument.slice(0, equals);
    const inline = equals === -1 ? undefined : argument.slice(equals + 1);
    const entry = spec[name];
    if (!entry) throw new UsageError('Unknown option ' + name);
    if (entry.boolean) {
      if (inline !== undefined) throw new UsageError(name + ' takes no value');
      options[entry.key] = true;
      continue;
    }
    const value = inline ?? argv[index + 1];
    if (value === undefined || (inline === undefined && value.startsWith('--'))) {
      throw new UsageError('Missing value for ' + name);
    }
    options[entry.key] = value;
    if (inline === undefined) index += 1;
  }
  return options;
}

export class UsageError extends Error {}

/** A URL without its credentials, safe for a log line. */
export function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol + '//' + url.host;
  } catch {
    return '<invalid url>';
  }
}

/**
 * The libpq environment for a database URL.
 *
 * The URL carries a password, so it is never passed as a command argument:
 * pg_dump, pg_restore and psql read these variables instead. Nothing here is
 * ever printed.
 */
export function postgresEnvironment(databaseUrl, base = process.env) {
  const url = new URL(databaseUrl);
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new UsageError('The database URL must start with postgres:// or postgresql://');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//u, ''));
  if (!database) throw new UsageError('The database URL has no database name');
  const environment = { ...base };
  environment.PGHOST = url.hostname;
  if (url.port) environment.PGPORT = url.port;
  if (url.username) environment.PGUSER = decodeURIComponent(url.username);
  if (url.password) environment.PGPASSWORD = decodeURIComponent(url.password);
  environment.PGDATABASE = database;
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode) environment.PGSSLMODE = sslmode;
  return environment;
}

/** The database name of a URL, for file names and evidence. */
export function databaseName(databaseUrl) {
  const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//u, ''));
  if (!/^[a-z][a-z0-9_]{0,62}$/u.test(name)) {
    throw new UsageError('The database name must match /^[a-z][a-z0-9_]{0,62}$/');
  }
  return name;
}

/** The session advisory lock that makes the collector a single writer. */
export const COLLECTOR_LOCK = 'ostia:collector:writer';

export const TRY_COLLECTOR_LOCK = `SELECT pg_try_advisory_lock(hashtext('${COLLECTOR_LOCK}')) AS acquired`;

export const RELEASE_COLLECTOR_LOCK = `SELECT pg_advisory_unlock(hashtext('${COLLECTOR_LOCK}')) AS released`;

/**
 * Sessions holding the collector advisory lock.
 *
 * A single bigint advisory key is stored in pg_locks as the high and low 32
 * bits of the key in classid and objid (objsubid 1), so the filter recomputes
 * them from hashtext. Other advisory locks (migrations use one) are excluded.
 */
export const COUNT_COLLECTOR_LOCK_HOLDERS = `
  SELECT count(*)::int AS holders
  FROM pg_locks
  WHERE locktype = 'advisory' AND granted AND objsubid = 1
    AND classid::bigint = ((hashtext('${COLLECTOR_LOCK}')::bigint >> 32) & 4294967295)
    AND objid::bigint = (hashtext('${COLLECTOR_LOCK}')::bigint & 4294967295)
`;
