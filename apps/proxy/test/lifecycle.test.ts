import { afterEach, describe, expect, test } from 'bun:test';
import { parseConfig } from '../src/config';
import { startProxy, type Connect, type ProxyOptions, type ProxyServer } from '../src/proxy';

const servers: ProxyServer[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

/** A proxy on ephemeral ports: tests must never bind the fixed defaults. */
function run(env: Record<string, string> = {}, options: ProxyOptions = {}): ProxyServer {
  const server = startProxy(
    parseConfig({ PROXY_PORT: '0', PROXY_METRICS_PORT: '0', ...env }),
    options,
  );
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

/** Resolve once `check` passes, or reject after `timeoutMs`. */
async function waitFor(check: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('condition not reached in time');
    await Bun.sleep(10);
  }
}

/** Connect a bare client; `closed` resolves when the proxy ends it. */
async function connect(port: number, handler: Partial<Bun.SocketHandler> = {}) {
  let markClosed: () => void = () => {};
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });
  const socket = await Bun.connect({
    hostname: '127.0.0.1',
    port,
    socket: {
      open() {},
      data() {},
      ...handler,
      close(socket) {
        markClosed();
        handler.close?.(socket);
      },
    },
  });
  return { socket, closed };
}

describe('upstream lifecycle', () => {
  test('an unreachable target fails the relay, records the error and frees the connection', async () => {
    const closedTarget = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { open() {}, close() {}, data() {} },
    });
    const target = closedTarget.port;
    closedTarget.stop(true);
    const proxy = run({ MYSQL_TARGET: `127.0.0.1:${target}` });

    const { closed } = await connect(proxy.port);
    await waitFor(() => proxy.metrics.snapshot().lastError !== null);
    expect(proxy.metrics.snapshot().lastError).toContain('ECONNREFUSED');
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
    await closed;
  });

  test('a connect that hangs times out, is reported and is cleaned up', async () => {
    // Never resolves: only the proxy's own timeout can end this connection.
    const hang: Connect = () => new Promise(() => {});
    const proxy = run({ PROXY_CONNECT_TIMEOUT_MS: '50' }, { connect: hang });

    const { closed } = await connect(proxy.port);
    await waitFor(() => proxy.metrics.snapshot().lastError !== null);
    expect(proxy.metrics.snapshot().lastError).toContain('timed out after 50ms');
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
    await closed;
  });

  test('a target that closes first ends the client side and frees the connection', async () => {
    const upstream = echoServer();
    const proxy = run({ MYSQL_TARGET: `127.0.0.1:${upstream.port}` });
    const { closed } = await connect(proxy.port);
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 1);

    upstream.stop(true);
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
    await closed;
  });

  test('stopping the proxy closes every relay', async () => {
    const upstream = echoServer();
    const proxy = run({ MYSQL_TARGET: `127.0.0.1:${upstream.port}` });
    const first = await connect(proxy.port);
    const second = await connect(proxy.port);
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 2);

    proxy.stop();
    expect(proxy.metrics.snapshot().activeConnections).toBe(0);
    await Promise.all([first.closed, second.closed]);
    proxy.stop(); // Idempotent: a second signal must not throw.
    upstream.stop(true);
  });

  test('a restart on the same port serves new connections with fresh metrics', async () => {
    const upstream = echoServer();
    const first = run({ MYSQL_TARGET: `127.0.0.1:${upstream.port}` });
    const port = first.port;
    const before = await connect(port);
    await waitFor(() => first.metrics.snapshot().activeConnections === 1);
    first.stop();
    await before.closed;

    const second = run({ MYSQL_TARGET: `127.0.0.1:${upstream.port}`, PROXY_PORT: String(port) });
    expect(second.port).toBe(port);
    expect(second.metrics.snapshot()).toMatchObject({ activeConnections: 0, totalConnections: 0 });

    const received: string[] = [];
    const after = await connect(port, {
      data(_socket, data) {
        received.push(new TextDecoder().decode(data));
      },
    });
    after.socket.write('after restart');
    await waitFor(() => received.join('') === 'after restart');
    expect(second.metrics.snapshot().totalConnections).toBe(1);
    after.socket.end();
    upstream.stop(true);
  });

  test('many short connections leave no active relay behind', async () => {
    const upstream = echoServer();
    const proxy = run({ MYSQL_TARGET: `127.0.0.1:${upstream.port}` });
    const clients = await Promise.all(Array.from({ length: 10 }, () => connect(proxy.port)));
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 10);
    for (const client of clients) client.socket.end();
    await waitFor(() => proxy.metrics.snapshot().activeConnections === 0);
    expect(proxy.metrics.snapshot().totalConnections).toBe(10);
    upstream.stop(true);
  });
});

describe('status exposure', () => {
  test('health and status both require the token when one is configured', async () => {
    const proxy = run({ PROXY_STATUS_TOKEN: 'status-secret' });
    const base = `http://127.0.0.1:${proxy.status?.port}`;
    const headers = { 'x-proxy-status-token': 'status-secret' };

    expect((await fetch(`${base}/health`)).status).toBe(401);
    const health = await fetch(`${base}/health`, { headers });
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', uptimeSeconds: expect.any(Number) });

    expect((await fetch(`${base}/proxy/status`)).status).toBe(401);
    expect((await fetch(`${base}/proxy/status`, { headers })).status).toBe(200);
  });

  test('refuses a non-loopback status bind without a token', () => {
    expect(() => parseConfig({ PROXY_METRICS_PORT: '0', PROXY_METRICS_HOST: '0.0.0.0' })).toThrow(
      'PROXY_STATUS_TOKEN',
    );
    expect(() =>
      parseConfig({
        PROXY_METRICS_PORT: '0',
        PROXY_METRICS_HOST: '0.0.0.0',
        PROXY_STATUS_TOKEN: 'status-secret',
      }),
    ).not.toThrow();
    // Loopback stays convenient for local development.
    expect(() => parseConfig({ PROXY_METRICS_PORT: '0' })).not.toThrow();
  });

  test('reads the connect timeout and disables it explicitly', () => {
    expect(parseConfig({}).connectTimeoutMs).toBe(5_000);
    expect(parseConfig({ PROXY_CONNECT_TIMEOUT_MS: '250' }).connectTimeoutMs).toBe(250);
    expect(parseConfig({ PROXY_CONNECT_TIMEOUT_MS: 'off' }).connectTimeoutMs).toBe(0);
    expect(() => parseConfig({ PROXY_CONNECT_TIMEOUT_MS: '-1' })).toThrow(
      'PROXY_CONNECT_TIMEOUT_MS',
    );
  });
});
