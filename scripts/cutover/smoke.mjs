#!/usr/bin/env bun
/**
 * Wave 9.2 smoke for the Hub to Ostia cutover, in the runbook's order.
 *
 * Nine ordered checks (docs/runbooks/cutover.md, step 4):
 *
 *   1. login-subdomain      apex sign-in lands on the tenant host with a session
 *   2. connect-verify       one Account verifies through a read-only Provider read
 *   3. inventory            the connected Account's services appear
 *   4. quota-analytics      quota report and analytics load without stale units
 *   5. one-flow             one Flow Run completes with a Run record as evidence
 *   6. key-gateway          a gateway key reaches its operation and nothing else
 *   7. mcp                  an MCP grant lists tools inside its scopes
 *   8. proxy                upstream.reachable and SELECT 1 through the proxy
 *   9. background-schedule  a job ran under the single scheduler writer
 *
 * Risky upstream steps are read-only or explicitly opted into: the Flow Run
 * needs --allow-flow-run, the gateway call is a read-only search, and the MCP
 * and proxy checks read state. A step without its inputs reports PENDING with
 * the exact steps that enable it; a failed step stops the run (later steps are
 * SKIPPED) because the runbook says not to skip ahead.
 *
 * Usage:
 *   bun scripts/cutover/smoke.mjs --base-url "$OSTIA_API_URL" \
 *     --tenant-host "$WORKSPACE_HOST" --session-cookie "$COOKIE" \
 *     --provider cloudflare --capability storage --account default \
 *     --database-url "$DATABASE_URL"
 *
 * Secrets come from flags or OSTIA_SMOKE_BASE_URL, OSTIA_SMOKE_SESSION_COOKIE,
 * OSTIA_SMOKE_GATEWAY_KEY, OSTIA_SMOKE_DATABASE_URL, CONTROL_MCP_BRIDGE_TOKEN,
 * PROXY_STATUS_URL and PROXY_STATUS_TOKEN; they are never printed.
 */
import { SQL } from 'bun';
import {
  COUNT_COLLECTOR_LOCK_HOLDERS,
  COLLECTOR_LOCK,
  UsageError,
  cookieOf,
  exitCode,
  fail,
  httpExchange,
  parseFlags,
  parseJsonBody,
  pass,
  pending,
  printResults,
  requestIdOf,
  skip,
} from './lib.mjs';
import { readFileSync } from 'node:fs';

const FLAGS = {
  '--base-url': { key: 'baseUrl' },
  '--apex-host': { key: 'apexHost' },
  '--tenant-host': { key: 'tenantHost' },
  '--session-cookie': { key: 'sessionCookie' },
  '--workspace-slug': { key: 'workspaceSlug' },
  '--fixture-auth': { key: 'fixtureAuth', boolean: true },
  '--provider': { key: 'provider' },
  '--capability': { key: 'capability' },
  '--account': { key: 'account' },
  '--gateway-key': { key: 'gatewayKey' },
  '--operation': { key: 'operation' },
  '--denied-operation': { key: 'deniedOperation' },
  '--flow-id': { key: 'flowId' },
  '--flow-run': { key: 'flowRun' },
  '--flow-run-file': { key: 'flowRunFile' },
  '--allow-flow-run': { key: 'allowFlowRun', boolean: true },
  '--bridge-token': { key: 'bridgeToken' },
  '--mcp-grant': { key: 'mcpGrant' },
  '--mcp-provider': { key: 'mcpProvider' },
  '--mcp-account': { key: 'mcpAccount' },
  '--mcp-capability': { key: 'mcpCapability' },
  '--mcp-denied-capability': { key: 'mcpDeniedCapability' },
  '--proxy-status-url': { key: 'proxyStatusUrl' },
  '--proxy-status-token': { key: 'proxyStatusToken' },
  '--mysql-host': { key: 'mysqlHost' },
  '--mysql-port': { key: 'mysqlPort' },
  '--mysql-user': { key: 'mysqlUser' },
  '--database-url': { key: 'databaseUrl' },
  '--max-collector-age-minutes': { key: 'maxCollectorAgeMinutes' },
  '--timeout-ms': { key: 'timeoutMs' },
  '--strict': { key: 'strict', boolean: true },
  '--json': { key: 'json', boolean: true },
};

export function parseArguments(argv, env = process.env) {
  const options = parseFlags(argv, FLAGS, {
    baseUrl: env.OSTIA_SMOKE_BASE_URL ?? env.OSTIA_API_URL,
    sessionCookie: env.OSTIA_SMOKE_SESSION_COOKIE,
    gatewayKey: env.OSTIA_SMOKE_GATEWAY_KEY,
    databaseUrl: env.OSTIA_SMOKE_DATABASE_URL,
    bridgeToken: env.CONTROL_MCP_BRIDGE_TOKEN,
    proxyStatusUrl: env.PROXY_STATUS_URL,
    proxyStatusToken: env.PROXY_STATUS_TOKEN,
    apexHost: env.OSTIA_SMOKE_APEX_HOST,
    tenantHost: env.OSTIA_SMOKE_TENANT_HOST,
    maxCollectorAgeMinutes: '15',
    timeoutMs: '10000',
    fixtureAuth: false,
    allowFlowRun: false,
    strict: false,
    json: false,
  });
  const timeout = Number(options.timeoutMs);
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new UsageError('--timeout-ms must be a positive integer');
  }
  options.timeoutMs = timeout;
  const age = Number(options.maxCollectorAgeMinutes);
  if (!Number.isFinite(age) || age <= 0) {
    throw new UsageError('--max-collector-age-minutes must be a positive number');
  }
  options.maxCollectorAgeMinutes = age;
  return options;
}

function tenantHost(options) {
  return options.tenantHost ?? new URL(options.baseUrl).host;
}

function requireBase(options, id) {
  if (options.baseUrl) return undefined;
  return pending(id, 'no API URL was given', [
    'Pass --base-url (or OSTIA_SMOKE_BASE_URL / OSTIA_API_URL) for the deployed Ostia API.',
  ]);
}

async function api(options, path, { method = 'GET', headers = {}, body, exchange } = {}) {
  const send = exchange ?? httpExchange;
  return send(new URL(path, options.baseUrl), {
    method,
    headers: {
      host: tenantHost(options),
      ...(options.sessionCookie ? { cookie: options.sessionCookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    timeoutMs: options.timeoutMs,
  });
}

/**
 * The fixture identity flow: apex sign-in, apex callback, tenant handoff.
 * It only runs when the API was started with OSTIA_AUTH_FIXTURE=1, like the
 * synthetic smoke in scripts/observability.
 */
export async function fixtureSignIn(options, exchange = httpExchange) {
  const send = (path, headers) =>
    exchange(new URL(path, options.baseUrl), { headers, timeoutMs: options.timeoutMs });
  const signIn = await send('/auth/sign-in?returnTo=%2F', { host: options.apexHost });
  if (signIn.status !== 302) {
    throw new Error('sign-in answered ' + signIn.status + ': ' + signIn.body.slice(0, 200));
  }
  const identity = cookieOf(signIn.headers);
  const location = signIn.headers.location;
  if (!identity || !location)
    throw new Error('sign-in did not set an identity cookie and a redirect');
  const callback = await send(location, { host: options.apexHost, cookie: identity });
  if (callback.status !== 302) {
    throw new Error('callback answered ' + callback.status + ': ' + callback.body.slice(0, 200));
  }
  const handoff = new URL(callback.headers.location, options.baseUrl);
  const landed = await send(handoff.pathname + handoff.search, { host: options.tenantHost });
  if (landed.status !== 302) {
    throw new Error('handoff answered ' + landed.status + ': ' + landed.body.slice(0, 200));
  }
  const session = cookieOf(landed.headers);
  if (!session) throw new Error('handoff did not set a session cookie');
  return {
    session,
    requestIds: [
      requestIdOf(signIn.headers),
      requestIdOf(callback.headers),
      requestIdOf(landed.headers),
    ],
  };
}

export async function loginSubdomain(options, deps = {}) {
  const id = 'login-subdomain';
  const missing = requireBase(options, id);
  if (missing) return missing;
  const exchange = deps.exchange ?? httpExchange;
  if (options.fixtureAuth) {
    if (!options.apexHost || !options.tenantHost) {
      return pending(id, '--fixture-auth needs --apex-host and --tenant-host', [
        'Pass the apex and Workspace hosts the local API serves, for example ostia.test and alpha.ostia.test.',
      ]);
    }
    try {
      const flow = await fixtureSignIn(options, exchange);
      return pass(id, 'apex sign-in, callback and tenant handoff completed', {
        requestIds: flow.requestIds.filter(Boolean),
        cookieHost: options.tenantHost,
      });
    } catch (error) {
      return fail(id, error instanceof Error ? error.message : String(error));
    }
  }
  if (!options.tenantHost) {
    return pending(id, 'no Workspace host was given', [
      'Pass --tenant-host <slug>.<base domain>.',
      'Sign in as the tester and pass --session-cookie, or run --fixture-auth locally.',
    ]);
  }
  if (!options.sessionCookie) {
    return pending(id, 'no tester session was given', [
      'Sign in on the Workspace subdomain and pass --session-cookie (or OSTIA_SMOKE_SESSION_COOKIE) with the host-only cookie.',
    ]);
  }
  try {
    const response = await api(options, '/workspace/current', { exchange });
    const body = parseJsonBody(response);
    if (response.status !== 200) {
      return fail(id, '/workspace/current answered ' + response.status + ' on the subdomain');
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
    return pass(id, 'the session lands on ' + body.workspace.slug, {
      requestId: requestIdOf(response.headers),
      workspace: body.workspace.slug,
      role: body.principal?.role,
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export async function connectVerify(options, deps = {}) {
  const id = 'connect-verify';
  const missing = requireBase(options, id);
  if (missing) return missing;
  if (!options.provider || !options.capability) {
    return pending(id, 'no Provider scope was given', [
      'Pass --provider and --capability (and --account when it is not the default Account).',
      'The check performs a read-only Provider read through GET /credentials-check.',
    ]);
  }
  try {
    const query = new URLSearchParams({
      provider: options.provider,
      capability: options.capability,
    });
    if (options.account) query.set('account', options.account);
    const response = await api(options, '/credentials-check?' + query.toString(), {
      exchange: deps.exchange,
    });
    const body = parseJsonBody(response);
    if (response.status !== 200) {
      return fail(
        id,
        '/credentials-check answered ' + response.status + ': ' + response.body.slice(0, 200),
      );
    }
    if (body?.state === 'verified') {
      return pass(id, options.provider + '/' + options.capability + ': ' + body.message, {
        requestId: requestIdOf(response.headers),
        state: body.state,
      });
    }
    if (body?.state === 'unsupported') {
      return pending(id, body.message, [
        'This Provider has no read-only access check; verify it with one read-only product call at cutover.',
      ]);
    }
    return fail(id, String(body?.state) + ': ' + String(body?.message));
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export async function inventoryStep(options, deps = {}) {
  const id = 'inventory';
  const missing = requireBase(options, id);
  if (missing) return missing;
  if (!options.provider || !options.capability) {
    return pending(id, 'no Provider scope was given', [
      'Pass --provider and --capability (and --account) for the connected Account.',
    ]);
  }
  try {
    const query = new URLSearchParams({
      provider: options.provider,
      capability: options.capability,
    });
    if (options.account) query.set('account', options.account);
    const response = await api(options, '/inventory?' + query.toString(), {
      exchange: deps.exchange,
    });
    const body = parseJsonBody(response);
    if (response.status !== 200) {
      return fail(
        id,
        '/inventory answered ' + response.status + ': ' + response.body.slice(0, 200),
      );
    }
    if (!Array.isArray(body?.resources)) {
      return fail(id, '/inventory did not answer a resource list');
    }
    return pass(
      id,
      body.resources.length + ' resource(s), quota headroom ' + String(body.headroom),
      {
        requestId: requestIdOf(response.headers),
        resources: body.resources.length,
        headroom: body.headroom,
      },
    );
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

/** Problems in one quota report: a unitless or stale measurement is never a pass. */
export function quotaProblems(reports, now = Date.now()) {
  const problems = [];
  for (const report of reports) {
    const scope = report.provider + '/' + report.capability + '/' + report.account;
    if (typeof report.reason !== 'string' || !report.reason) {
      problems.push(scope + ': no reason for its status');
    }
    const expires = Date.parse(report.measurement?.expiresAt);
    if (Number.isFinite(expires) && expires < now) {
      problems.push(scope + ': stale measurement');
    }
    for (const metric of report.measurement?.metrics ?? []) {
      if (typeof metric.unit !== 'string' || !metric.unit || metric.unit === 'unknown') {
        problems.push(scope + '/' + metric.metric + ': unknown unit');
      }
    }
  }
  return problems;
}

export async function quotaAnalytics(options, deps = {}) {
  const id = 'quota-analytics';
  const missing = requireBase(options, id);
  if (missing) return missing;
  try {
    const now = deps.now ? deps.now() : Date.now();
    const to = new Date(now).toISOString();
    const from = new Date(now - 7 * 86_400_000).toISOString();
    const [quotas, analytics] = await Promise.all([
      api(options, '/quotas', { exchange: deps.exchange }),
      api(options, '/analytics?from=' + from + '&to=' + to, { exchange: deps.exchange }),
    ]);
    const quotaBody = parseJsonBody(quotas);
    const analyticsBody = parseJsonBody(analytics);
    if (quotas.status !== 200 || !Array.isArray(quotaBody)) {
      return fail(id, '/quotas answered ' + quotas.status);
    }
    if (analytics.status !== 200 || typeof analyticsBody?.summary !== 'object') {
      return fail(id, '/analytics answered ' + analytics.status);
    }
    if (quotaBody.length === 0) {
      return pending(id, 'the Workspace reports no quota scopes', [
        'Connect an Account first; there is nothing to measure yet.',
      ]);
    }
    const problems = quotaProblems(quotaBody, now);
    if (problems.length > 0) return fail(id, problems.slice(0, 5).join('; '), { problems });
    return pass(
      id,
      quotaBody.length +
        ' scope(s) and ' +
        (analyticsBody.series?.length ?? 0) +
        ' analytics series, no stale or unknown units',
      {
        requestIds: [requestIdOf(quotas.headers), requestIdOf(analytics.headers)].filter(Boolean),
        scopes: quotaBody.length,
        series: analyticsBody.series?.length ?? 0,
      },
    );
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

const RUNNING = new Set(['running', 'rollback-pending']);

export async function oneFlow(options, deps = {}) {
  const id = 'one-flow';
  const missing = requireBase(options, id);
  if (missing) return missing;
  if (!options.flowId) {
    return pending(id, 'no Flow was chosen', ['Pass --flow-id for the Flow to run once.']);
  }
  if (!options.allowFlowRun) {
    return pending(id, 'running a Flow is a write, so it is opt-in', [
      'Pass --allow-flow-run once the tester accepts one real Flow Run (W4).',
      'Pass --flow-run-file with the Run request (provider, account, capability, operation, name, kind).',
    ]);
  }
  try {
    const request = options.flowRun
      ? JSON.parse(options.flowRun)
      : options.flowRunFile
        ? JSON.parse(readFileSync(options.flowRunFile, 'utf8'))
        : undefined;
    if (!request || typeof request !== 'object') {
      return fail(id, 'pass --flow-run or --flow-run-file with the Run request JSON');
    }
    const newKey = deps.randomKey ?? (() => crypto.randomUUID());
    const idempotencyKey = 'cutover-smoke-' + newKey();
    const launched = await api(options, '/flows/' + options.flowId + '/runs', {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey, 'content-type': 'application/json' },
      body: request,
      exchange: deps.exchange,
    });
    const run = parseJsonBody(launched);
    if (launched.status !== 200 && launched.status !== 201) {
      return fail(id, 'POST /flows/' + options.flowId + '/runs answered ' + launched.status);
    }
    if (!run?.id) return fail(id, 'the launch did not answer a Run id');
    const sleep = deps.sleep ?? ((ms) => Bun.sleep(ms));
    const attempts = deps.attempts ?? 30;
    let detail = run;
    for (let attempt = 0; attempt < attempts && RUNNING.has(detail.status); attempt += 1) {
      await sleep(deps.intervalMs ?? 2000);
      const polled = await api(options, '/flows/' + options.flowId + '/runs/' + run.id, {
        exchange: deps.exchange,
      });
      detail = parseJsonBody(polled) ?? detail;
    }
    if (detail.status !== 'completed') {
      return fail(id, 'Run ' + run.id + ' ended ' + String(detail.status), { runId: run.id });
    }
    const evidence = (detail.steps ?? []).filter((step) => step.decisionId !== undefined);
    if (
      (detail.steps ?? []).length === 0 ||
      (evidence.length === 0 && !detail.resource && !detail.keyId)
    ) {
      return fail(id, 'Run ' + run.id + ' completed without a step or resource as evidence', {
        runId: run.id,
      });
    }
    return pass(id, 'Run ' + run.id + ' completed with ' + detail.steps.length + ' step(s)', {
      runId: run.id,
      status: detail.status,
      steps: detail.steps.map((step) => step.stage + ':' + step.outcome),
      ...(detail.resource ? { resource: detail.resource.kind + '/' + detail.resource.name } : {}),
      ...(detail.keyId ? { keyId: detail.keyId } : {}),
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export async function keyGateway(options, deps = {}) {
  const id = 'key-gateway';
  const missing = requireBase(options, id);
  if (missing) return missing;
  if (!options.gatewayKey || !options.operation || !options.deniedOperation) {
    return pending(id, 'no gateway key, operation or denied operation was given', [
      'Issue the new gateway key for one Flow and pass --gateway-key (or OSTIA_SMOKE_GATEWAY_KEY) with --operation.',
      'Pass --denied-operation with another real gateway operation to prove the key is refused outside its grant.',
    ]);
  }
  try {
    const send = (operation) =>
      api(options, '/gateway/' + operation, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + options.gatewayKey,
          'content-type': 'application/json',
        },
        body: { query: 'ostia cutover smoke', limit: 1 },
        exchange: deps.exchange,
      });
    const positive = await send(options.operation);
    const body = parseJsonBody(positive);
    if (positive.status !== 200) {
      return fail(id, '/gateway/' + options.operation + ' answered ' + positive.status);
    }
    if (!body?.requestId) return fail(id, 'the gateway answered without a request id');
    const denied = await send(options.deniedOperation);
    if (denied.status === 200) {
      return fail(id, 'the key reached ' + options.deniedOperation + ' outside its grant');
    }
    if (denied.status === 404) {
      return pending(id, options.deniedOperation + ' is not a gateway operation (404)', [
        'Pass --denied-operation with another real gateway operation to prove the key is refused there.',
      ]);
    }
    return pass(
      id,
      options.operation +
        ' answered ' +
        body.requestId +
        '; ' +
        options.deniedOperation +
        ' was refused with ' +
        denied.status,
      { requestId: body.requestId, deniedStatus: denied.status },
    );
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export async function mcpTools(options, deps = {}) {
  const id = 'mcp';
  const missing = requireBase(options, id);
  if (missing) return missing;
  if (!options.bridgeToken || !options.mcpGrant) {
    return pending(id, 'no MCP bridge token or grant was given', [
      'Re-consent the MCP client and pass --mcp-grant <grant id> with --bridge-token (CONTROL_MCP_BRIDGE_TOKEN).',
    ]);
  }
  try {
    const authorization = { authorization: 'Bearer ' + options.bridgeToken };
    const active = await api(options, '/mcp-access/grants/' + options.mcpGrant, {
      headers: authorization,
      exchange: deps.exchange,
    });
    if (active.status !== 200 || parseJsonBody(active)?.active !== true) {
      return fail(id, 'grant ' + options.mcpGrant + ' is not active (' + active.status + ')');
    }
    const invoke = (tool, input) =>
      api(options, '/mcp-access/invoke', {
        method: 'POST',
        headers: { ...authorization, 'content-type': 'application/json' },
        body: { grantId: options.mcpGrant, tool, input },
        exchange: deps.exchange,
      });
    const listed = await invoke('providers', {});
    const services = parseJsonBody(listed);
    if (listed.status !== 200 || !Array.isArray(services)) {
      return fail(id, 'the grant did not list its services (' + listed.status + ')');
    }
    if (services.length === 0) {
      return fail(id, 'grant ' + options.mcpGrant + ' lists no services');
    }
    const summary = services.length + ' service(s) listed for the grant';
    if (!options.mcpProvider || !options.mcpCapability || !options.mcpAccount) {
      return pass(id, summary, { grantId: options.mcpGrant, services: services.length });
    }
    const scoped = {
      capability: options.mcpCapability,
      provider: options.mcpProvider,
      account: options.mcpAccount,
    };
    const allowed = await invoke('inventory', scoped);
    if (allowed.status === 403) {
      return fail(id, 'the grant does not cover the named service');
    }
    if (allowed.status !== 200) {
      return fail(id, 'the granted inventory call answered ' + allowed.status);
    }
    if (options.mcpDeniedCapability) {
      const denied = await invoke('inventory', {
        ...scoped,
        capability: options.mcpDeniedCapability,
      });
      if (denied.status === 200) {
        return fail(id, 'the grant reached ' + options.mcpDeniedCapability + ' outside its scopes');
      }
      return pass(
        id,
        summary +
          '; ' +
          options.mcpCapability +
          ' served and ' +
          options.mcpDeniedCapability +
          ' refused',
        { grantId: options.mcpGrant, services: services.length, refusedStatus: denied.status },
      );
    }
    return pass(id, summary + '; ' + options.mcpCapability + ' served', {
      grantId: options.mcpGrant,
      services: services.length,
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

export async function proxyStep(options, deps = {}) {
  const id = 'proxy';
  if (!options.proxyStatusUrl) {
    return pending(id, 'no proxy status URL was given', [
      'Pass --proxy-status-url (or PROXY_STATUS_URL) and --proxy-status-token (or PROXY_STATUS_TOKEN).',
      'For SELECT 1, pass --mysql-host, --mysql-port and --mysql-user and set MYSQL_PWD.',
    ]);
  }
  const run =
    deps.run ??
    ((name, args, env) => {
      const child = Bun.spawnSync({ cmd: [name, ...args], env, stdout: 'pipe', stderr: 'pipe' });
      return {
        exitCode: child.exitCode ?? 1,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
      };
    });
  try {
    const statusUrl = new URL(options.proxyStatusUrl);
    statusUrl.searchParams.set('probe', '1');
    const status = await (deps.exchange ?? httpExchange)(statusUrl, {
      headers: options.proxyStatusToken ? { 'x-proxy-status-token': options.proxyStatusToken } : {},
      timeoutMs: options.timeoutMs,
    });
    const body = parseJsonBody(status);
    if (status.status !== 200) return fail(id, 'the proxy status answered ' + status.status);
    if (body?.upstream?.reachable !== true) {
      return fail(id, 'upstream.reachable is ' + String(body?.upstream?.reachable));
    }
    const summary =
      'upstream reachable, ' +
      String(body.activeConnections ?? 0) +
      ' active connection(s), uptime ' +
      String(body.uptimeSeconds ?? 0) +
      's';
    if (!options.mysqlHost) {
      return pending(id, summary + '; SELECT 1 was not run', [
        'Pass --mysql-host, --mysql-port and --mysql-user and set MYSQL_PWD to run SELECT 1 through the proxy.',
      ]);
    }
    if (!process.env.MYSQL_PWD) {
      return pending(id, summary + '; MYSQL_PWD is not set', [
        'Set MYSQL_PWD (never a command argument) for the tester MySQL user.',
      ]);
    }
    const query = run(
      'mysql',
      [
        '-h',
        options.mysqlHost,
        '-P',
        options.mysqlPort ?? '3307',
        '-u',
        options.mysqlUser ?? 'default',
        '--batch',
        '--skip-column-names',
        '-e',
        'SELECT 1',
      ],
      process.env,
    );
    if (query.exitCode !== 0) {
      return fail(id, 'mysql through the proxy failed: ' + query.stderr.trim().split('\n').at(-1));
    }
    if (query.stdout.trim() !== '1') {
      return fail(id, 'SELECT 1 answered ' + query.stdout.trim());
    }
    return pass(id, summary + '; SELECT 1 answered 1', {
      upstreamReachable: true,
      activeConnections: body.activeConnections,
    });
  } catch (error) {
    return fail(id, error instanceof Error ? error.message : String(error));
  }
}

/** Jobs and collector state for one Workspace, read inside its tenant context. */
export async function scheduleState(sql, workspaceSlug) {
  const workspaces = workspaceSlug
    ? await sql.unsafe('SELECT id, slug FROM workspaces WHERE slug = $1', [workspaceSlug])
    : await sql.unsafe('SELECT id, slug FROM workspaces ORDER BY slug');
  if (workspaceSlug && workspaces.length === 0) {
    throw new Error('Workspace ' + workspaceSlug + ' was not found');
  }
  const total = {
    workspaces: workspaces.length,
    queued: 0,
    expiredLeases: 0,
    deadLastHour: 0,
    oldestQueuedSeconds: 0,
    lastCollector: null,
  };
  for (const workspace of workspaces) {
    const row = await sql.begin(async (tx) => {
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspace.id]);
      const jobs = await tx.unsafe(`
        SELECT
          count(*) FILTER (WHERE status = 'queued') AS queued,
          count(*) FILTER (WHERE status = 'running' AND lease_expires_at < now()) AS expired,
          count(*) FILTER (WHERE status = 'dead' AND completed_at > now() - interval '1 hour') AS dead,
          coalesce(max(extract(epoch FROM now() - available_at))
            FILTER (WHERE status = 'queued'), 0) AS oldest
        FROM jobs`);
      const collector = await tx.unsafe(
        'SELECT status, finished_at FROM collector_runs ORDER BY started_at DESC LIMIT 1',
      );
      return { jobs: jobs[0], collector: collector[0] };
    });
    total.queued += Number(row.jobs?.queued ?? 0);
    total.expiredLeases += Number(row.jobs?.expired ?? 0);
    total.deadLastHour += Number(row.jobs?.dead ?? 0);
    total.oldestQueuedSeconds = Math.max(
      total.oldestQueuedSeconds,
      Math.round(Number(row.jobs?.oldest ?? 0)),
    );
    if (row.collector) {
      const finished = row.collector.finished_at
        ? new Date(row.collector.finished_at).getTime()
        : 0;
      if (total.lastCollector === null || finished > total.lastCollector.finishedAt) {
        total.lastCollector = { status: row.collector.status, finishedAt: finished };
      }
    }
  }
  return total;
}

export async function backgroundSchedule(options, deps = {}) {
  const id = 'background-schedule';
  if (!options.databaseUrl) {
    return pending(id, 'no database URL was given', [
      'Pass --database-url (or OSTIA_SMOKE_DATABASE_URL) with a read-only monitoring role.',
    ]);
  }
  const sql = deps.sql ?? new SQL(options.databaseUrl, { max: 1 });
  const close = !deps.sql;
  try {
    const state = await (deps.scheduleState ?? scheduleState)(sql, options.workspaceSlug);
    const holders = Number((await sql.unsafe(COUNT_COLLECTOR_LOCK_HOLDERS))[0]?.holders ?? 0);
    if (holders > 1) {
      return fail(id, 'double writer: ' + holders + ' sessions hold ' + COLLECTOR_LOCK, {
        holders,
      });
    }
    if (holders === 0) {
      if (state.queued > 0 || state.expiredLeases > 0) {
        return fail(
          id,
          'jobs are waiting (' +
            state.queued +
            ' queued, ' +
            state.expiredLeases +
            ' expired lease(s)) but no scheduler holds ' +
            COLLECTOR_LOCK,
        );
      }
      return pending(id, 'no scheduler writer holds ' + COLLECTOR_LOCK, [
        'Start exactly one Ostia scheduler with the writer lock, then re-run.',
        'The writer lock in the product is still PENDING (Wave 7 report item 4).',
      ]);
    }
    if (state.expiredLeases > 0) return fail(id, state.expiredLeases + ' expired job lease(s)');
    if (state.deadLastHour > 0)
      return fail(id, state.deadLastHour + ' dead job(s) in the last hour');
    if (state.oldestQueuedSeconds > 900) {
      return fail(id, 'the oldest queued job is ' + state.oldestQueuedSeconds + 's old');
    }
    const now = deps.now ? deps.now() : Date.now();
    const maxAge = options.maxCollectorAgeMinutes * 60_000;
    if (!state.lastCollector) {
      return fail(id, 'no collector run is recorded; the scheduler has not dispatched');
    }
    const age = now - state.lastCollector.finishedAt;
    if (age > maxAge) {
      return fail(
        id,
        'the last collector run finished ' + Math.round(age / 60_000) + ' minute(s) ago',
      );
    }
    return pass(
      id,
      'one writer, collector ' +
        state.lastCollector.status +
        ' ' +
        Math.round(age / 1000) +
        's ago, ' +
        state.queued +
        ' queued job(s)',
      {
        holders,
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

export const STEPS = [
  { id: 'login-subdomain', run: loginSubdomain },
  { id: 'connect-verify', run: connectVerify },
  { id: 'inventory', run: inventoryStep },
  { id: 'quota-analytics', run: quotaAnalytics },
  { id: 'one-flow', run: oneFlow },
  { id: 'key-gateway', run: keyGateway },
  { id: 'mcp', run: mcpTools },
  { id: 'proxy', run: proxyStep },
  { id: 'background-schedule', run: backgroundSchedule },
];

/**
 * Runs the steps in order. A FAIL stops the run and the rest are SKIPPED; a
 * PENDING continues, because the runbook accepts an explicitly owned gap.
 */
export async function runSmoke(options, deps = {}) {
  const steps = deps.steps ?? STEPS;
  const results = [];
  let stopped = false;
  for (const step of steps) {
    if (stopped) {
      results.push(skip(step.id, 'not run: an earlier check failed'));
      continue;
    }
    let result;
    try {
      result = await step.run(options, deps);
    } catch (error) {
      result = fail(step.id, error instanceof Error ? error.message : String(error));
    }
    results.push(result);
    if (result.status === 'FAIL') stopped = true;
  }
  return results;
}

if (import.meta.main) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const results = await runSmoke(options);
    printResults(results, { json: options.json, strict: options.strict, event: 'cutover.smoke' });
    process.exit(exitCode(results, { strict: options.strict }));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}
