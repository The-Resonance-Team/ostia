import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import mysql from 'mysql2/promise';
import { parseConfig } from '../src/config';
import { startProxy, type ProxyServer } from '../src/proxy';

const IMAGE = 'mysql:8';
const CONTAINER = `control-proxy-test-${process.pid}`;
const PASSWORD = 'test';
const TIMEOUT = 180_000;

const dockerAvailable =
  Bun.spawnSync(['docker', 'info'], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0;

/** Run a command and return its trimmed stdout, throwing on a non-zero exit. */
function docker(...args: string[]): string {
  const result = Bun.spawnSync(['docker', ...args], { stderr: 'pipe' });
  if (result.exitCode !== 0) {
    throw new Error(`docker ${args.join(' ')} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
}

/** Host port Docker assigned to the container's 3306. */
function mappedPort(): number {
  const mapping = docker('port', CONTAINER, '3306');
  return Number(mapping.slice(mapping.lastIndexOf(':') + 1));
}

async function connect(port: number) {
  return mysql.createConnection({
    host: '127.0.0.1',
    port,
    user: 'root',
    password: PASSWORD,
    // The throwaway container serves caching_sha2_password without TLS.
    allowPublicKeyRetrieval: true,
  });
}

describe.skipIf(!dockerAvailable)('MySQL through the proxy', () => {
  let proxy: ProxyServer;
  let mysqlPort: number;

  beforeAll(async () => {
    docker(
      'run',
      '--rm',
      '-d',
      '--name',
      CONTAINER,
      '-e',
      `MYSQL_ROOT_PASSWORD=${PASSWORD}`,
      '-p',
      '127.0.0.1::3306',
      IMAGE,
    );
    mysqlPort = mappedPort();
    const deadline = Date.now() + TIMEOUT / 2;
    for (;;) {
      try {
        const connection = await connect(mysqlPort);
        await connection.end();
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await Bun.sleep(1_000);
      }
    }
    proxy = startProxy(
      parseConfig({
        PROXY_PORT: '0',
        PROXY_METRICS_PORT: '0',
        MYSQL_TARGET: `127.0.0.1:${mysqlPort}`,
      }),
    );
  }, TIMEOUT);

  afterAll(async () => {
    proxy?.stop();
    if (dockerAvailable) docker('rm', '-f', CONTAINER);
  }, TIMEOUT / 2);

  test(
    'runs a query end to end and counts the traffic',
    async () => {
      const connection = await connect(proxy.port);
      try {
        const [rows] = await connection.query<mysql.RowDataPacket[]>('SELECT 1 + 1 AS answer');
        expect(rows).toHaveLength(1);
        expect(rows[0]?.answer).toBe(2);
      } finally {
        await connection.end();
      }

      const deadline = Date.now() + 5_000;
      while (proxy.metrics.snapshot().activeConnections !== 0) {
        if (Date.now() > deadline) throw new Error('connection stayed active');
        await Bun.sleep(20);
      }
      const metrics = proxy.metrics.snapshot();
      expect(metrics.totalConnections).toBe(1);
      expect(metrics.bytesFromClient).toBeGreaterThan(0);
      expect(metrics.bytesToClient).toBeGreaterThan(0);
      expect(metrics.lastError).toBeNull();
      expect(metrics.target).toBe(`127.0.0.1:${mysqlPort}`);
    },
    TIMEOUT,
  );

  test(
    'serves the same metrics on /proxy/status',
    async () => {
      const response = await fetch(`http://127.0.0.1:${proxy.status?.port}/proxy/status`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        totalConnections: 1,
        lastError: null,
        target: `127.0.0.1:${mysqlPort}`,
      });
      expect(body.bytesFromClient).toBeGreaterThan(0);
      expect(body.bytesToClient).toBeGreaterThan(0);
    },
    TIMEOUT,
  );
});
