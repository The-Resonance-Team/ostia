import { afterEach, describe, expect, test } from 'bun:test';
import {
  STEPS,
  backgroundSchedule,
  connectVerify,
  fixtureSignIn,
  inventoryStep,
  keyGateway,
  loginSubdomain,
  mcpTools,
  oneFlow,
  parseArguments,
  proxyStep,
  quotaAnalytics,
  quotaProblems,
  runSmoke,
} from './smoke.mjs';

const servers = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

/** A throwaway HTTP server; routes map a path to a handler. */
function serve(routes) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const handler = routes[url.pathname];
      if (!handler) return new Response('not found', { status: 404 });
      return handler(request, url);
    },
  });
  servers.push(server);
  return 'http://127.0.0.1:' + server.port;
}

const json = (value, init = {}) =>
  new Response(JSON.stringify(value), {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-request-id': 'req-1',
      ...init.headers,
    },
  });

const base = { baseUrl: 'http://127.0.0.1:9', timeoutMs: 1000 };

describe('smoke steps follow the runbook', () => {
  test('the nine steps are in the documented order', () => {
    expect(STEPS.map(({ id }) => id)).toEqual([
      'login-subdomain',
      'connect-verify',
      'inventory',
      'quota-analytics',
      'one-flow',
      'key-gateway',
      'mcp',
      'proxy',
      'background-schedule',
    ]);
  });

  test('a FAIL stops the run and the rest are skipped; pending continues', async () => {
    const steps = [
      { id: 'a', run: async () => ({ id: 'a', status: 'PASS', detail: 'ok' }) },
      { id: 'b', run: async () => ({ id: 'b', status: 'PENDING', detail: 'later' }) },
      { id: 'c', run: async () => ({ id: 'c', status: 'FAIL', detail: 'boom' }) },
      { id: 'd', run: async () => ({ id: 'd', status: 'PASS', detail: 'never' }) },
    ];
    const results = await runSmoke({}, { steps });
    expect(results.map(({ status }) => status)).toEqual(['PASS', 'PENDING', 'FAIL', 'SKIP']);
  });

  test('a thrown step is a failure, not a crash', async () => {
    const results = await runSmoke(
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

describe('smoke arguments', () => {
  test('reads environment fallbacks for hosts and secrets', () => {
    const options = parseArguments([], {
      OSTIA_API_URL: 'https://api.invalid',
      OSTIA_SMOKE_SESSION_COOKIE: 'ostia_s=x',
      OSTIA_SMOKE_GATEWAY_KEY: 'ostia_gk_fixture',
      PROXY_STATUS_URL: 'http://127.0.0.1:3308/proxy/status',
      PROXY_STATUS_TOKEN: 'fixture-token',
    });
    expect(options).toMatchObject({
      baseUrl: 'https://api.invalid',
      sessionCookie: 'ostia_s=x',
      gatewayKey: 'ostia_gk_fixture',
      proxyStatusUrl: 'http://127.0.0.1:3308/proxy/status',
      proxyStatusToken: 'fixture-token',
      timeoutMs: 10000,
      maxCollectorAgeMinutes: 15,
      fixtureAuth: false,
      allowFlowRun: false,
    });
  });

  test('flags, defaults and validation', () => {
    const options = parseArguments([
      '--tenant-host=alpha.ostia.test',
      '--fixture-auth',
      '--allow-flow-run',
      '--timeout-ms',
      '2500',
    ]);
    expect(options.tenantHost).toBe('alpha.ostia.test');
    expect(options.fixtureAuth).toBe(true);
    expect(options.allowFlowRun).toBe(true);
    expect(options.timeoutMs).toBe(2500);
    expect(() => parseArguments(['--nope'])).toThrow('Unknown option');
    expect(() => parseArguments(['--timeout-ms', '0'])).toThrow('positive integer');
    expect(() => parseArguments(['--max-collector-age-minutes', 'soon'])).toThrow(
      'positive number',
    );
  });
});

describe('login-subdomain', () => {
  test('the fixture flow follows apex sign-in, callback and tenant handoff', async () => {
    const baseUrl = serve({
      '/auth/sign-in': () =>
        new Response(null, {
          status: 302,
          headers: {
            location: '/auth/callback?code=fixture&state=s',
            'set-cookie': 'ostia_id=identity; Path=/',
            'x-request-id': 'req-signin',
          },
        }),
      '/auth/callback': () =>
        new Response(null, {
          status: 302,
          headers: { location: '/auth/handoff?code=h', 'x-request-id': 'req-callback' },
        }),
      '/auth/handoff': () =>
        new Response(null, {
          status: 302,
          headers: {
            location: '/',
            'set-cookie': 'ostia_s=session; Path=/; HttpOnly',
            'x-request-id': 'req-handoff',
          },
        }),
    });
    const flow = await fixtureSignIn({
      baseUrl,
      apexHost: 'ostia.test',
      tenantHost: 'alpha.ostia.test',
      timeoutMs: 1000,
    });
    expect(flow.session).toBe('ostia_s=session');
    expect(flow.requestIds).toEqual(['req-signin', 'req-callback', 'req-handoff']);
  });

  test('an existing tester session must resolve the expected Workspace', async () => {
    const baseUrl = serve({
      '/workspace/current': () =>
        json({ workspace: { id: 'w', slug: 'alpha' }, principal: { role: 'owner' } }),
    });
    const options = { ...base, baseUrl, tenantHost: 'alpha.test', sessionCookie: 'ostia_s=x' };
    expect((await loginSubdomain(options)).status).toBe('PASS');
    expect((await loginSubdomain({ ...options, workspaceSlug: 'beta' })).status).toBe('FAIL');
  });

  test('without a host or session it is PENDING with the exact steps', async () => {
    const result = await loginSubdomain(base);
    expect(result.status).toBe('PENDING');
    expect(result.steps.join(' ')).toContain('--tenant-host');
  });
});

describe('connect-verify', () => {
  test('a verified read-only check passes', async () => {
    const baseUrl = serve({
      '/credentials-check': () => json({ state: 'verified', message: 'read accepted' }),
    });
    const result = await connectVerify({
      ...base,
      baseUrl,
      provider: 'cloudflare',
      capability: 'storage',
    });
    expect(result.status).toBe('PASS');
    expect(result.detail).toContain('read accepted');
  });

  test('unsupported is pending, rejected is a failure', async () => {
    const unsupported = serve({
      '/credentials-check': () => json({ state: 'unsupported', message: 'no read check' }),
    });
    expect(
      (
        await connectVerify({
          ...base,
          baseUrl: unsupported,
          provider: 'cloudflare',
          capability: 'storage',
        })
      ).status,
    ).toBe('PENDING');
    const rejected = serve({
      '/credentials-check': () => json({ state: 'rejected', message: '401' }),
    });
    expect(
      (
        await connectVerify({
          ...base,
          baseUrl: rejected,
          provider: 'cloudflare',
          capability: 'storage',
        })
      ).status,
    ).toBe('FAIL');
  });
});

describe('inventory', () => {
  test('reports resources and headroom', async () => {
    const baseUrl = serve({
      '/inventory': () => json({ resources: [{ id: '1', kind: 'bucket' }], headroom: 42 }),
    });
    const result = await inventoryStep({
      ...base,
      baseUrl,
      provider: 'cloudflare',
      capability: 'storage',
    });
    expect(result.status).toBe('PASS');
    expect(result.detail).toContain('1 resource(s)');
    expect(result.detail).toContain('42');
  });

  test('an error answer is a failure', async () => {
    const baseUrl = serve({
      '/inventory': () => json({ message: 'bad gateway' }, { status: 502 }),
    });
    const result = await inventoryStep({
      ...base,
      baseUrl,
      provider: 'cloudflare',
      capability: 'storage',
    });
    expect(result.status).toBe('FAIL');
  });
});

describe('quota-analytics', () => {
  const scope = {
    provider: 'cloudflare',
    account: 'default',
    capability: 'storage',
    headroomPercent: 50,
    unknown: false,
    reason: 'ready',
    measurement: {
      expiresAt: '2999-01-01T00:00:00.000Z',
      metrics: [{ metric: 'requests', unit: 'requests' }],
    },
  };

  test('a clean report has no problems', () => {
    expect(quotaProblems([scope], Date.now())).toEqual([]);
  });

  test('a missing reason, an unknown unit and a stale measurement are problems', () => {
    const problems = quotaProblems(
      [
        { ...scope, reason: undefined },
        {
          ...scope,
          measurement: { ...scope.measurement, metrics: [{ metric: 'x', unit: 'unknown' }] },
        },
        {
          ...scope,
          measurement: { ...scope.measurement, expiresAt: '2000-01-01T00:00:00.000Z' },
        },
      ],
      Date.now(),
    );
    expect(problems.join('\n')).toContain('no reason');
    expect(problems.join('\n')).toContain('unknown unit');
    expect(problems.join('\n')).toContain('stale measurement');
  });

  test('an expired measurement with no metric rows is still stale', () => {
    const expired = {
      ...scope,
      measurement: { expiresAt: '2000-01-01T00:00:00.000Z', metrics: [] },
    };
    expect(quotaProblems([expired], Date.now())).toContain(
      'cloudflare/storage/default: stale measurement',
    );
  });

  test('loads both endpoints, and an empty Workspace is pending', async () => {
    const clean = serve({
      '/quotas': () => json([scope]),
      '/analytics': () => json({ summary: {}, series: [] }),
    });
    expect((await quotaAnalytics({ ...base, baseUrl: clean })).status).toBe('PASS');
    const empty = serve({
      '/quotas': () => json([]),
      '/analytics': () => json({ summary: {}, series: [] }),
    });
    expect((await quotaAnalytics({ ...base, baseUrl: empty })).status).toBe('PENDING');
    const broken = serve({
      '/quotas': () => json([{ ...scope, reason: undefined }]),
      '/analytics': () => json({ summary: {}, series: [] }),
    });
    expect((await quotaAnalytics({ ...base, baseUrl: broken })).status).toBe('FAIL');
  });
});

describe('one-flow', () => {
  test('is opt-in and needs a Run request', async () => {
    const withoutFlow = await oneFlow(base);
    expect(withoutFlow.status).toBe('PENDING');
    const withoutConsent = await oneFlow({ ...base, flowId: 'flow-1' });
    expect(withoutConsent.status).toBe('PENDING');
    const withoutBody = await oneFlow({ ...base, flowId: 'flow-1', allowFlowRun: true });
    expect(withoutBody.status).toBe('FAIL');
  });

  test('a completed Run with evidence passes; a failed Run fails', async () => {
    const baseUrl = serve({
      '/flows/f1/runs': () => json({ id: 'r1', status: 'running', steps: [] }),
      '/flows/f1/runs/r1': () =>
        json({
          id: 'r1',
          status: 'completed',
          steps: [{ stage: 'Route decision', outcome: 'selected', decisionId: 'd1' }],
        }),
      '/flows/f2/runs': () => json({ id: 'r2', status: 'running', steps: [] }),
      '/flows/f2/runs/r2': () =>
        json({
          id: 'r2',
          status: 'failed',
          steps: [{ stage: 'Provider write', outcome: 'failed' }],
        }),
    });
    const run = (flowId) =>
      oneFlow(
        {
          ...base,
          baseUrl,
          flowId,
          allowFlowRun: true,
          flowRun: JSON.stringify({ provider: 'cloudflare' }),
        },
        { sleep: async () => {}, attempts: 2, intervalMs: 0 },
      );
    const completed = await run('f1');
    expect(completed.status).toBe('PASS');
    expect(completed.detail).toContain('r1');
    expect((await run('f2')).status).toBe('FAIL');
  });
});

describe('key-gateway', () => {
  test('the granted operation passes and another is refused', async () => {
    const baseUrl = serve({
      '/gateway/search': () => json({ requestId: 'req-gateway', results: [] }),
      '/gateway/scrape': () => json({ message: 'outside the grant' }, { status: 403 }),
    });
    const result = await keyGateway({
      ...base,
      baseUrl,
      gatewayKey: 'ostia_gk_fixture',
      operation: 'search',
      deniedOperation: 'scrape',
    });
    expect(result.status).toBe('PASS');
    expect(result.evidence).toMatchObject({ requestId: 'req-gateway', deniedStatus: 403 });
  });

  test('a key that reaches another operation is a failure', async () => {
    const baseUrl = serve({
      '/gateway/search': () => json({ requestId: 'req-gateway' }),
      '/gateway/scrape': () => json({ requestId: 'req-other' }),
    });
    const result = await keyGateway({
      ...base,
      baseUrl,
      gatewayKey: 'ostia_gk_fixture',
      operation: 'search',
      deniedOperation: 'scrape',
    });
    expect(result.status).toBe('FAIL');
  });

  test('without a denied operation, or with one that does not exist, the scope is not proven', async () => {
    const baseUrl = serve({
      '/gateway/search': () => json({ requestId: 'req-gateway' }),
      '/gateway/missing': () => json({ message: 'Search operation not found' }, { status: 404 }),
    });
    expect(
      (await keyGateway({ ...base, baseUrl, gatewayKey: 'g', operation: 'search' })).status,
    ).toBe('PENDING');
    expect(
      (
        await keyGateway({
          ...base,
          baseUrl,
          gatewayKey: 'g',
          operation: 'search',
          deniedOperation: 'missing',
        })
      ).status,
    ).toBe('PENDING');
  });
});

describe('mcp', () => {
  test('lists the grant services and serves a scoped inventory call', async () => {
    const baseUrl = serve({
      '/mcp-access/grants/g1': () => json({ active: true }),
      '/mcp-access/invoke': async (request) => {
        const body = await request.json();
        if (body.tool === 'providers')
          return json([{ provider: 'cloudflare', capability: 'storage', accounts: ['default'] }]);
        if (body.input.capability === 'storage') return json({ resources: [] });
        return json({ message: 'outside the grant' }, { status: 403 });
      },
    });
    const listed = await mcpTools({
      ...base,
      baseUrl,
      bridgeToken: 'fixture-bridge',
      mcpGrant: 'g1',
    });
    expect(listed.status).toBe('PASS');
    expect(listed.detail).toContain('1 service(s)');
    const scoped = await mcpTools({
      ...base,
      baseUrl,
      bridgeToken: 'fixture-bridge',
      mcpGrant: 'g1',
      mcpProvider: 'cloudflare',
      mcpAccount: 'default',
      mcpCapability: 'storage',
      mcpDeniedCapability: 'compute',
    });
    expect(scoped.status).toBe('PASS');
    expect(scoped.evidence.refusedStatus).toBe(403);
  });

  test('an inactive grant is a failure', async () => {
    const baseUrl = serve({ '/mcp-access/grants/g1': () => json({ active: false }) });
    const result = await mcpTools({
      ...base,
      baseUrl,
      bridgeToken: 'fixture-bridge',
      mcpGrant: 'g1',
    });
    expect(result.status).toBe('FAIL');
  });
});

describe('proxy', () => {
  test('is pending without a status URL', async () => {
    expect((await proxyStep({})).status).toBe('PENDING');
  });

  /** The exchange returns a plain { status, headers, body }, like httpExchange. */
  const exchangeJson = (value) => async () => ({
    status: 200,
    headers: {},
    body: JSON.stringify(value),
  });

  test('an unreachable upstream fails and a reachable one without MySQL is pending', async () => {
    const unreachable = await proxyStep(
      { proxyStatusUrl: 'http://127.0.0.1:3308/proxy/status', timeoutMs: 1000 },
      {
        exchange: exchangeJson({
          upstream: { reachable: false },
          activeConnections: 0,
          uptimeSeconds: 1,
        }),
      },
    );
    expect(unreachable.status).toBe('FAIL');
    const reachable = await proxyStep(
      { proxyStatusUrl: 'http://127.0.0.1:3308/proxy/status', timeoutMs: 1000 },
      {
        exchange: exchangeJson({
          upstream: { reachable: true },
          activeConnections: 2,
          uptimeSeconds: 9,
        }),
      },
    );
    expect(reachable.status).toBe('PENDING');
    expect(reachable.detail).toContain('SELECT 1 was not run');
  });

  test('SELECT 1 through the proxy completes the check', async () => {
    const previous = process.env.MYSQL_PWD;
    process.env.MYSQL_PWD = 'fixture-password';
    try {
      const result = await proxyStep(
        {
          proxyStatusUrl: 'http://127.0.0.1:3308/proxy/status',
          timeoutMs: 1000,
          mysqlHost: '127.0.0.1',
          mysqlPort: '3307',
          mysqlUser: 'tester',
        },
        {
          exchange: exchangeJson({
            upstream: { reachable: true },
            activeConnections: 0,
            uptimeSeconds: 9,
          }),
          run: (name, args, env) => {
            expect(name).toBe('mysql');
            expect(args.join(' ')).not.toContain('fixture-password');
            expect(env.MYSQL_PWD).toBe('fixture-password');
            return { exitCode: 0, stdout: '1\n', stderr: '' };
          },
        },
      );
      expect(result.status).toBe('PASS');
    } finally {
      if (previous === undefined) delete process.env.MYSQL_PWD;
      else process.env.MYSQL_PWD = previous;
    }
  });
});

describe('background-schedule', () => {
  function fakeSql(holders) {
    return {
      async unsafe() {
        return [{ holders }];
      },
      async close() {},
    };
  }
  const fresh = {
    workspaces: 1,
    queued: 0,
    expiredLeases: 0,
    deadLastHour: 0,
    oldestQueuedSeconds: 0,
    lastCollector: { status: 'succeeded', finishedAt: Date.now() - 1000 },
  };

  test('is pending without a database URL', async () => {
    expect((await backgroundSchedule({})).status).toBe('PENDING');
  });

  test('no writer is pending when idle and a failure when jobs wait', async () => {
    const idle = await backgroundSchedule(
      { databaseUrl: 'postgres://monitor@db.invalid/ostia', maxCollectorAgeMinutes: 15 },
      { sql: fakeSql(0), scheduleState: async () => ({ ...fresh, lastCollector: null }) },
    );
    expect(idle.status).toBe('PENDING');
    const waiting = await backgroundSchedule(
      { databaseUrl: 'postgres://monitor@db.invalid/ostia', maxCollectorAgeMinutes: 15 },
      { sql: fakeSql(0), scheduleState: async () => ({ ...fresh, queued: 2 }) },
    );
    expect(waiting.status).toBe('FAIL');
  });

  test('one writer with a fresh collector passes; a stale one fails', async () => {
    const options = {
      databaseUrl: 'postgres://monitor@db.invalid/ostia',
      maxCollectorAgeMinutes: 15,
    };
    expect(
      (await backgroundSchedule(options, { sql: fakeSql(1), scheduleState: async () => fresh }))
        .status,
    ).toBe('PASS');
    expect(
      (
        await backgroundSchedule(options, {
          sql: fakeSql(1),
          scheduleState: async () => ({
            ...fresh,
            lastCollector: { status: 'succeeded', finishedAt: Date.now() - 60 * 60_000 },
          }),
        })
      ).status,
    ).toBe('FAIL');
    const double = await backgroundSchedule(options, {
      sql: fakeSql(2),
      scheduleState: async () => fresh,
    });
    expect(double.status).toBe('FAIL');
    expect(double.detail).toContain('double writer');
  });
});
