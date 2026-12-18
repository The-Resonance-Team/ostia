import { afterEach, describe, expect, test } from 'bun:test';
import { parseConfig, parseTarget } from '../src/config';
import { describeError, Metrics } from '../src/metrics';
import { startProxy, type ProxyServer } from '../src/proxy';

const servers: ProxyServer[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

/** A proxy on ephemeral ports: tests must never bind the fixed defaults. */
function run(config = parseConfig({ PROXY_PORT: '0', PROXY_METRICS_PORT: '0' })): ProxyServer {
  const server = startProxy(config);
  servers.push(server);
  return server;
}

/** A TCP echo server standing in for MySQL: whatever the client sends comes back. */
function echoServer() {
  return Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      data(socket, data) {
        socket.write(data);
      },
      open() {},
      close() {},
    },
  });
}

async function connect(port: number, handler: Bun.SocketHandler) {
  return Bun.connect({ hostname: '127.0.0.1', port, socket: handler });
}

/** Resolve once `check` passes, or reject after `timeoutMs`. */
async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time');
    await Bun.sleep(10);
  }
}

describe('configuration', () => {
  test('defaults to 3307 forwarding to 127.0.0.1:3306', () => {
    const config = parseConfig({});
    expect(config).toMatchObject({
      port: 3307,
      targetHost: '127.0.0.1',
      targetPort: 3306,
      metricsPort: 3308,
    });
  });

  test('reads the port, target and metrics port from the environment', () => {
    const config = parseConfig({
      PROXY_PORT: '13307',
      MYSQL_TARGET: 'db.internal:3309',
      PROXY_METRICS_PORT: '13308',
    });
    expect(config).toMatchObject({
      port: 13307,
      targetHost: 'db.internal',
      targetPort: 3309,
      metricsPort: 13308,
    });
  });

  test('disables the status endpoint with PROXY_METRICS_PORT=off', () => {
    expect(parseConfig({ PROXY_METRICS_PORT: 'off' }).metricsPort).toBeNull();
  });

  test('leaves the status token open by default and reads it from the environment', () => {
    expect(parseConfig({}).statusToken).toBeNull();
    expect(parseConfig({ PROXY_STATUS_TOKEN: 'status-secret' }).statusToken).toBe('status-secret');
  });

  test('rejects an invalid port', () => {
    expect(() => parseConfig({ PROXY_PORT: 'mysql' })).toThrow('PROXY_PORT');
  });

  test('keeps 3306 for a target without a port and rejects an invalid one', () => {
    expect(parseTarget('10.0.0.5')).toEqual({ hostname: '10.0.0.5', port: 3306 });
    expect(() => parseTarget('10.0.0.5:99999')).toThrow('MYSQL_TARGET');
  });
});

describe('TCP relay', () => {
  test('forwards bytes in both directions and counts them', async () => {
    const upstream = echoServer();
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${upstream.port}`,
      }),
    );
    const received: string[] = [];
    const client = await connect(proxy.port, {
      data(_socket, data) {
        received.push(new TextDecoder().decode(data));
      },
      open() {},
      close() {},
    });

    client.write('hello mysql');
    await waitFor(() => received.join('') === 'hello mysql');

    await waitFor(() => proxy.metrics.snapshot().activeConnections === 1);
    const metrics = proxy.metrics.snapshot();
    expect(metrics.totalConnections).toBe(1);
    expect(metrics.bytesFromClient).toBe(11);
    expect(metrics.bytesToClient).toBe(11);

    client.end();
    upstream.stop(true);
  });

  test('drops the active count when the client disconnects', async () => {
    const upstream = echoServer();
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${upstream.port}`,
      }),
    );
    const client = await connect(proxy.port, { open() {}, close() {}, data() {} });
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 1);
    client.end();
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
    expect(proxy.metrics.snapshot().totalConnections).toBe(1);
    upstream.stop(true);
  });

  test('records the last error when the target is unreachable', async () => {
    const closed = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { open() {}, close() {}, data() {} },
    });
    const target = closed.port;
    closed.stop(true);
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${target}`,
      }),
    );
    await connect(proxy.port, { open() {}, close() {}, data() {} });
    await waitFor(() => proxy.metrics.snapshot().lastError !== null);
    expect(proxy.metrics.snapshot().lastError).toContain('ECONNREFUSED');
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
  });
});

describe('status endpoint', () => {
  test('serves the metrics as JSON on /proxy/status', async () => {
    const upstream = echoServer();
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${upstream.port}`,
      }),
    );
    const client = await connect(proxy.port, { open() {}, close() {}, data() {} });
    await waitFor(() => proxy.metrics.snapshot().totalConnections === 1);

    const response = await fetch(`http://127.0.0.1:${proxy.status?.port}/proxy/status`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      activeConnections: 1,
      totalConnections: 1,
      bytesFromClient: 0,
      bytesToClient: 0,
      lastError: null,
      target: `127.0.0.1:${upstream.port}`,
    });
    expect(typeof body.uptimeSeconds).toBe('number');

    const exposition = await fetch(`http://127.0.0.1:${proxy.status?.port}/metrics`);
    expect(exposition.status).toBe(200);
    expect(await exposition.text()).toContain('ostia_proxy_active_connections 1');

    const missing = await fetch(`http://127.0.0.1:${proxy.status?.port}/nope`);
    expect(missing.status).toBe(404);

    client.end();
    upstream.stop(true);
  });

  test('checks upstream TCP reachability without counting a relay connection', async () => {
    const upstream = echoServer();
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${upstream.port}`,
      }),
    );
    try {
      const url = `http://127.0.0.1:${proxy.status?.port}/proxy/status`;
      const passive = await fetch(url);
      expect(await passive.json()).not.toHaveProperty('upstream');
      const active = await fetch(`${url}?probe=1`);
      expect(await active.json()).toMatchObject({
        totalConnections: 0,
        upstream: { reachable: true, checkedAt: expect.any(String) },
      });
    } finally {
      upstream.stop(true);
    }
  });

  test('requires the status token when configured', async () => {
    const proxy = run(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        PROXY_STATUS_TOKEN: 'status-secret',
      }),
    );
    const url = `http://127.0.0.1:${proxy.status?.port}/proxy/status`;

    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(`${url}?token=wrong`)).status).toBe(401);
    expect((await fetch(`${url}?token=status-secret`)).status).toBe(200);
    expect(
      (await fetch(url, { headers: { 'x-proxy-status-token': 'status-secret' } })).status,
    ).toBe(200);
  });
});

describe('Metrics', () => {
  test('sums bytes per direction and keeps the last error', () => {
    const metrics = new Metrics();
    const first = metrics.open();
    metrics.open();
    metrics.countFromClient(10);
    metrics.countToClient(20);
    metrics.countFromClient(5);
    metrics.recordError(new Error('boom'));
    metrics.close(first);

    expect(metrics.snapshot()).toMatchObject({
      activeConnections: 1,
      totalConnections: 2,
      bytesFromClient: 15,
      bytesToClient: 20,
      lastError: 'boom',
    });
  });

  test('summarizes non-Error values', () => {
    expect(describeError('refused')).toBe('refused');
    expect(describeError(new AggregateError([new Error('a'), new Error('b')]))).toBe('a; b');
    expect(describeError(undefined)).toBe('unknown error');
  });
});
