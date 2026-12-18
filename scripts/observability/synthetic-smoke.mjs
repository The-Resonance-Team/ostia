#!/usr/bin/env bun
/**
 * Synthetic smoke for the four beta paths: wildcard TLS, auth callback,
 * quota collection and the job queue.
 *
 * It probes a real deployment (or a local API booted with the fixture
 * identity provider) and never fakes a result: a probe that needs staging
 * reports PENDING with the exact steps to enable it, and --strict turns any
 * PENDING into a failure for a fully provisioned environment.
 *
 * Usage:
 *   bun scripts/observability/synthetic-smoke.mjs --base-url http://127.0.0.1:3311 \
 *     --apex-host ostia.test --tenant-host alpha.ostia.test --fixture-auth \
 *     --database-url postgres://ostia:ostia@127.0.0.1:5432/ostia_test
 *
 * Secrets (session cookie, gateway key, database URL) come from flags or from
 * OSTIA_SMOKE_SESSION_COOKIE, OSTIA_SMOKE_GATEWAY_KEY and OSTIA_SMOKE_DATABASE_URL.
 * They are never printed.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as tlsConnect } from 'node:tls';
import { SQL } from 'bun';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export class UsageError extends Error {}

const OPTIONS = {
  '--base-url': 'baseUrl',
  '--apex-host': 'apexHost',
  '--tenant-host': 'tenantHost',
  '--tenant-url': 'tenantUrl',
  '--session-cookie': 'sessionCookie',
  '--gateway-key': 'gatewayKey',
  '--database-url': 'databaseUrl',
  '--workspace-id': 'workspaceId',
  '--timeout-ms': 'timeoutMs',
};

/** Parses the flags; env fallbacks keep secrets out of the process list. */
export function parseArguments(argv, env = process.env) {
  const options = {
    baseUrl: env.OSTIA_SMOKE_BASE_URL,
    apexHost: undefined,
    tenantHost: undefined,
    tenantUrl: env.OSTIA_SMOKE_TENANT_URL,
    sessionCookie: env.OSTIA_SMOKE_SESSION_COOKIE,
    gatewayKey: env.OSTIA_SMOKE_GATEWAY_KEY,
    databaseUrl: env.OSTIA_SMOKE_DATABASE_URL,
    workspaceId: undefined,
    timeoutMs: 5000,
    fixtureAuth: false,
    strict: false,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--fixture-auth') {
      options.fixtureAuth = true;
      continue;
    }
    if (argument === '--strict') {
      options.strict = true;
      continue;
    }
    if (argument === '--json') {
      options.json = true;
      continue;
    }
    const key = OPTIONS[argument];
    if (!key) throw new UsageError('Unknown option ' + argument);
    const value = argv[index + 1];
    if (value === undefined) throw new UsageError('Missing value for ' + argument);
    options[key] = key === 'timeoutMs' ? Number(value) : value;
    index += 1;
  }
  if (!options.baseUrl) throw new UsageError('--base-url (or OSTIA_SMOKE_BASE_URL) is required');
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new UsageError('--timeout-ms must be a positive integer');
  }
  return options;
}

/** One HTTP exchange with an explicit Host header; redirects are not followed. */
function exchange(url, { method = 'GET', headers = {}, timeoutMs = 5000 } = {}) {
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
        headers: { host: target.host, ...headers },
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
    request.end();
  });
}

function origin(url) {
  const target = new URL(url);
  return target.protocol + '//' + target.host;
}

function requestId(headers) {
  const value = headers['x-request-id'];
  return Array.isArray(value) ? value[0] : value;
}

function parseCookie(headers) {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const first = list[0];
  return first ? first.split(';')[0] : undefined;
}

/** A TLS handshake with SNI, a trusted chain and a hostname match. */
function tlsHandshake(host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect(
      { host, port, servername: host, rejectUnauthorized: true, timeout: timeoutMs },
      () => {
        const certificate = socket.getPeerCertificate();
        const authorized = socket.authorized;
        const authorizationError = socket.authorizationError;
        socket.end();
        resolve({ authorized, authorizationError, certificate });
      },
    );
    socket.on('timeout', () => socket.destroy(new Error('TLS handshake timed out')));
    socket.on('error', reject);
  });
}

function pass(probe, detail, evidence) {
  return { probe, status: 'PASS', detail, ...(evidence ? { evidence } : {}) };
}

function fail(probe, detail, evidence) {
  return { probe, status: 'FAIL', detail, ...(evidence ? { evidence } : {}) };
}

function pending(probe, detail, steps) {
  return { probe, status: 'PENDING', detail, steps };
}

export async function probeWildcardTls(options) {
  const tenantUrl = options.tenantUrl ?? (options.tenantHost ? origin(options.baseUrl) : undefined);
  const tenantHost = options.tenantHost ?? (tenantUrl ? new URL(tenantUrl).hostname : undefined);
  if (!tenantUrl || !tenantHost) {
    return pending('wildcard-tls', 'no tenant host was given', [
      'Pass --tenant-host <slug>.<base-domain> and --tenant-url https://<slug>.<base-domain>.',
      'The probe then opens a TLS connection with SNI=<tenant host>, requires a trusted chain and a matching certificate, and GETs /health over it.',
    ]);
  }
  const target = new URL(tenantUrl);
  if (target.protocol !== 'https:') {
    return pending('wildcard-tls', 'the tenant origin is ' + target.protocol + ', not https', [
      'Run the probe against the staging wildcard origin once DNS and Cloudflare Universal SSL are provisioned (ADR 0022).',
      'Locally, host routing is covered by the auth and quota probes; TLS is not simulated with a self-signed certificate.',
    ]);
  }
  const { certificate } = await tlsHandshake(
    tenantHost,
    Number(target.port || 443),
    options.timeoutMs,
  );
  const expiresAt = new Date(certificate.valid_to);
  const daysLeft = Math.floor((expiresAt.getTime() - Date.now()) / 86_400_000);
  const health = await exchange(new URL('/health', target), {
    timeoutMs: options.timeoutMs,
  });
  if (health.status !== 200) {
    return fail('wildcard-tls', '/health over the tenant origin answered ' + health.status);
  }
  if (daysLeft < 7) {
    return fail('wildcard-tls', 'the certificate expires in ' + daysLeft + ' days');
  }
  return pass(
    'wildcard-tls',
    'trusted certificate for ' + tenantHost + ', expires in ' + daysLeft + ' days',
    { expiresAt: expiresAt.toISOString(), san: certificate.subjectaltname },
  );
}

/** Runs the ADR 0022 flow through the fixture provider (local/test only). */
async function fixtureSignIn(options) {
  const signIn = await exchange(new URL('/auth/sign-in?returnTo=%2F', options.baseUrl), {
    headers: { host: options.apexHost },
    timeoutMs: options.timeoutMs,
  });
  if (signIn.status !== 302) {
    throw new Error('sign-in answered ' + signIn.status + ': ' + signIn.body.slice(0, 200));
  }
  const identity = parseCookie(signIn.headers);
  const location = signIn.headers.location;
  if (!identity || !location)
    throw new Error('sign-in did not set an identity cookie and a redirect');
  const callback = await exchange(new URL(location, options.baseUrl), {
    headers: { host: options.apexHost, cookie: identity },
    timeoutMs: options.timeoutMs,
  });
  if (callback.status !== 302) {
    throw new Error('callback answered ' + callback.status + ': ' + callback.body.slice(0, 200));
  }
  const handoff = new URL(callback.headers.location, options.baseUrl);
  const exchangeHandoff = await exchange(
    new URL(handoff.pathname + handoff.search, options.baseUrl),
    {
      headers: { host: options.tenantHost },
      timeoutMs: options.timeoutMs,
    },
  );
  if (exchangeHandoff.status !== 302) {
    throw new Error(
      'handoff answered ' + exchangeHandoff.status + ': ' + exchangeHandoff.body.slice(0, 200),
    );
  }
  const session = parseCookie(exchangeHandoff.headers);
  if (!session) throw new Error('handoff did not set a session cookie');
  return {
    session,
    requestIds: [
      requestId(signIn.headers),
      requestId(callback.headers),
      requestId(exchangeHandoff.headers),
    ],
  };
}

export async function probeAuthCallback(options) {
  const response = await exchange(new URL('/auth/callback', options.baseUrl), {
    headers: { host: options.apexHost },
    timeoutMs: options.timeoutMs,
  });
  const id = requestId(response.headers);
  if (response.status === 401) {
    return pass('auth-callback', 'callback is reachable and refuses a request without a session', {
      requestId: id,
    });
  }
  if (response.status === 302) {
    return pass('auth-callback', 'callback redirected (an existing identity session)', {
      requestId: id,
    });
  }
  return fail('auth-callback', 'callback answered ' + response.status + ', expected 401 or 302', {
    requestId: id,
    body: response.body.slice(0, 300),
  });
}

export async function probeQuotaCollection(options) {
  const tenantHost =
    options.tenantHost ?? (options.tenantUrl ? new URL(options.tenantUrl).hostname : undefined);
  const tenantOrigin = options.tenantUrl ?? options.baseUrl;
  if (!tenantHost) {
    return pending('quota-collection', 'no tenant host was given', [
      'Pass --tenant-host <slug>.<base-domain> and a credential.',
      'Run against the test Workspace, never a customer Workspace.',
    ]);
  }
  const cookie = options.sessionCookie;
  const authorization = options.gatewayKey ? 'Bearer ' + options.gatewayKey : undefined;
  if (!cookie && !authorization) {
    return pending('quota-collection', 'no session cookie or gateway key was given', [
      'Sign in to the test Workspace and export the host-only session cookie as OSTIA_SMOKE_SESSION_COOKIE, or issue an ostia_gk_ key with read scope and export OSTIA_SMOKE_GATEWAY_KEY.',
      'Run: bun scripts/observability/synthetic-smoke.mjs --base-url <origin> --tenant-host <slug>.<domain>.',
    ]);
  }
  const response = await exchange(new URL('/quotas', tenantOrigin), {
    headers: {
      host: tenantHost,
      ...(cookie ? { cookie } : {}),
      ...(authorization ? { authorization } : {}),
    },
    timeoutMs: options.timeoutMs,
  });
  const id = requestId(response.headers);
  if (response.status !== 200) {
    return fail('quota-collection', '/quotas answered ' + response.status, {
      requestId: id,
      body: response.body.slice(0, 300),
    });
  }
  let reports;
  try {
    reports = JSON.parse(response.body);
  } catch {
    return fail('quota-collection', '/quotas did not answer JSON', { requestId: id });
  }
  if (!Array.isArray(reports)) {
    return fail('quota-collection', '/quotas did not answer an array', { requestId: id });
  }
  return pass('quota-collection', '/quotas answered ' + reports.length + ' scope(s)', {
    requestId: id,
    scopes: reports.length,
  });
}

export function summarizeJobQueue(stats) {
  const problems = [];
  if (stats.expiredLeases > 0) problems.push(stats.expiredLeases + ' expired lease(s)');
  if (stats.deadLastHour > 0) problems.push(stats.deadLastHour + ' dead job(s) in the last hour');
  if (stats.oldestQueuedSeconds > 900) {
    problems.push('oldest queued job is ' + stats.oldestQueuedSeconds + 's old');
  }
  return problems;
}

async function jobQueueStats(sql, workspaceId) {
  const workspaces = workspaceId
    ? await sql.unsafe('SELECT id FROM workspaces WHERE id = $1', [workspaceId])
    : await sql.unsafe('SELECT id FROM workspaces ORDER BY id');
  if (workspaceId && workspaces.length === 0)
    throw new Error('Workspace ' + workspaceId + ' not found');
  const total = {
    workspaces: workspaces.length,
    queued: 0,
    expiredLeases: 0,
    deadLastHour: 0,
    oldestQueuedSeconds: 0,
  };
  for (const workspace of workspaces) {
    const row = await sql.begin(async (transaction) => {
      await transaction.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspace.id]);
      const rows = await transaction.unsafe(`
        SELECT
          count(*) FILTER (WHERE status = 'queued') AS queued,
          count(*) FILTER (WHERE status = 'running' AND lease_expires_at < now()) AS expired,
          count(*) FILTER (WHERE status = 'dead' AND completed_at > now() - interval '1 hour') AS dead,
          coalesce(max(extract(epoch FROM now() - available_at))
            FILTER (WHERE status = 'queued'), 0) AS oldest
        FROM jobs`);
      return rows[0];
    });
    total.queued += Number(row.queued);
    total.expiredLeases += Number(row.expired);
    total.deadLastHour += Number(row.dead);
    total.oldestQueuedSeconds = Math.max(total.oldestQueuedSeconds, Math.round(Number(row.oldest)));
  }
  return total;
}

export async function probeJobQueue(options) {
  if (!options.databaseUrl) {
    return pending('job-queue', 'no database URL was given', [
      'Pass --database-url (or OSTIA_SMOKE_DATABASE_URL) with a read-only monitoring role for the test Workspace.',
      'The probe counts queued, expired-lease and dead jobs per Workspace inside app.workspace_id transactions, exactly as the worker reads them.',
    ]);
  }
  const sql = new SQL(options.databaseUrl, { max: 1 });
  try {
    const stats = await jobQueueStats(sql, options.workspaceId);
    const problems = summarizeJobQueue(stats);
    if (problems.length > 0) {
      return fail('job-queue', problems.join('; '), stats);
    }
    return pass(
      'job-queue',
      stats.workspaces +
        ' Workspace(s): ' +
        stats.queued +
        ' queued, no expired leases or dead jobs',
      stats,
    );
  } finally {
    await sql.close();
  }
}

/** Runs every probe; a thrown probe is a failure, never a skip. */
export async function runSmoke(options) {
  const results = [];
  if (options.fixtureAuth) {
    const flow = await fixtureSignIn(options);
    options.sessionCookie = flow.session;
    results.push(
      pass('auth-callback', 'apex sign-in, callback and tenant handoff completed', {
        requestIds: flow.requestIds.filter(Boolean),
      }),
    );
  }
  const probes = options.fixtureAuth
    ? [probeWildcardTls, probeQuotaCollection, probeJobQueue]
    : [probeWildcardTls, probeAuthCallback, probeQuotaCollection, probeJobQueue];
  for (const probe of probes) {
    const name = probe.name
      .replace(/^probe/u, '')
      .replace(/[A-Z]/gu, (letter) => '-' + letter.toLowerCase());
    try {
      results.push(await probe(options));
    } catch (error) {
      results.push(fail(name, error instanceof Error ? error.message : String(error)));
    }
  }
  return results;
}

function print(results, options) {
  if (options.json) {
    console.log(JSON.stringify({ event: 'smoke.summary', results }));
  } else {
    for (const result of results) {
      console.log('[' + result.status + '] ' + result.probe + ': ' + result.detail);
      for (const step of result.steps ?? []) console.log('    - ' + step);
    }
  }
  const failed = results.filter((result) => result.status === 'FAIL').length;
  const pendingCount = results.filter((result) => result.status === 'PENDING').length;
  const passed = results.filter((result) => result.status === 'PASS').length;
  if (!options.json) {
    console.log(passed + ' passed, ' + pendingCount + ' pending, ' + failed + ' failed');
  }
  if (failed > 0 || (options.strict && pendingCount > 0)) return 1;
  return 0;
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (!options.apexHost) {
      const host = new URL(options.baseUrl).hostname;
      if (LOOPBACK.has(host)) {
        throw new UsageError(
          '--apex-host is required when --base-url points at a loopback address',
        );
      }
      options.apexHost = host;
    }
    const results = await runSmoke(options);
    process.exit(print(results, options));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}
