export type ProxyConfig = {
  /** Port the MySQL clients connect to. */
  port: number;
  /** Address `port` binds to; loopback by default. */
  hostname: string;
  /** MySQL server the traffic is forwarded to. */
  targetHost: string;
  targetPort: number;
  /** How long an upstream TCP connect may take; `0` waits forever. */
  connectTimeoutMs: number;
  /** Port of the JSON status endpoint; `null` disables it. */
  metricsPort: number | null;
  metricsHostname: string;
  /** Shared secret the status endpoint requires; `null` leaves it open on loopback. */
  statusToken: string | null;
};

export const DEFAULT_PORT = 3307;
export const DEFAULT_METRICS_PORT = 3308;
export const DEFAULT_TARGET = '127.0.0.1:3306';
export const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;

export function parseConfig(env: Record<string, string | undefined>): ProxyConfig {
  const target = parseTarget(env.MYSQL_TARGET ?? DEFAULT_TARGET);
  const metricsPort = parseOptionalPort(env.PROXY_METRICS_PORT, DEFAULT_METRICS_PORT);
  const metricsHostname = env.PROXY_METRICS_HOST ?? '127.0.0.1';
  const statusToken = env.PROXY_STATUS_TOKEN ? env.PROXY_STATUS_TOKEN : null;
  // The status endpoint reports live tenant traffic. Off loopback it must be
  // authenticated, never accidentally public.
  if (metricsPort !== null && statusToken === null && !isLoopback(metricsHostname)) {
    throw new Error('PROXY_STATUS_TOKEN is required when PROXY_METRICS_HOST is not loopback');
  }
  return {
    port: parsePort('PROXY_PORT', env.PROXY_PORT, DEFAULT_PORT),
    hostname: env.PROXY_HOST ?? '127.0.0.1',
    targetHost: target.hostname,
    targetPort: target.port,
    connectTimeoutMs: parseOptionalTimeout(
      'PROXY_CONNECT_TIMEOUT_MS',
      env.PROXY_CONNECT_TIMEOUT_MS,
      DEFAULT_CONNECT_TIMEOUT_MS,
    ),
    metricsPort,
    metricsHostname,
    statusToken,
  };
}

/** `host:port`; a bare host keeps the default MySQL port 3306. */
export function parseTarget(value: string): { hostname: string; port: number } {
  const trimmed = value.trim();
  const separator = trimmed.lastIndexOf(':');
  if (separator === -1) return { hostname: trimmed || '127.0.0.1', port: 3306 };

  const hostname = trimmed.slice(0, separator) || '127.0.0.1';
  const port = Number(trimmed.slice(separator + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MYSQL_TARGET has an invalid port: ${JSON.stringify(value)}`);
  }
  return { hostname, port };
}

/** Whether a bind address stays on this machine. */
export function isLoopback(hostname: string): boolean {
  return ['127.0.0.1', '::1', 'localhost', '0:0:0:0:0:0:0:1'].includes(hostname);
}

function parsePort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${name} must be a port number, got ${JSON.stringify(value)}`);
  }
  return port;
}

function parseOptionalPort(value: string | undefined, fallback: number): number | null {
  if (value === 'off' || value === 'false') return null;
  return parsePort('PROXY_METRICS_PORT', value, fallback);
}

function parseOptionalTimeout(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  if (value === 'off' || value === 'false') return 0;
  const timeout = Number(value);
  if (!Number.isInteger(timeout) || timeout < 0) {
    throw new Error(
      `${name} must be a non-negative number of milliseconds, got ${JSON.stringify(value)}`,
    );
  }
  return timeout;
}
