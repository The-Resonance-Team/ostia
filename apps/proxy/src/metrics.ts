/** The counters the proxy keeps for every listener, readable at any time. */
export type ProxyMetrics = {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  lastError: string | null;
  target: string | null;
  uptimeSeconds: number;
};

/** Handle for one live connection; pass it back to `close` when the relay ends. */
export type Connection = object;

/**
 * Counters for one proxy process. Byte counts are cumulative since start and
 * survive the connection that carried them; `active` is the set of open relays.
 */
export class Metrics {
  readonly #active = new Set<Connection>();
  readonly #startedAt = Date.now();
  #target: string | null = null;
  #total = 0;
  #fromClient = 0;
  #toClient = 0;
  #lastError: string | null = null;

  setTarget(target: string): void {
    this.#target = target;
  }

  open(): Connection {
    const connection: Connection = {};
    this.#active.add(connection);
    this.#total += 1;
    return connection;
  }

  close(connection: Connection): void {
    this.#active.delete(connection);
  }

  countFromClient(bytes: number): void {
    this.#fromClient += bytes;
  }

  countToClient(bytes: number): void {
    this.#toClient += bytes;
  }

  recordError(error: unknown): void {
    this.#lastError = describeError(error);
  }

  snapshot(): ProxyMetrics {
    return {
      activeConnections: this.#active.size,
      totalConnections: this.#total,
      bytesFromClient: this.#fromClient,
      bytesToClient: this.#toClient,
      lastError: this.#lastError,
      target: this.#target,
      uptimeSeconds: Math.round((Date.now() - this.#startedAt) / 1000),
    };
  }
}

/**
 * Renders the proxy counters as Prometheus text exposition.
 *
 * No target label: the upstream address is deployment configuration and the
 * status listener is private, but a metric label is the wrong place for it.
 * A non-null last error becomes `ostia_proxy_last_error 1`; the message stays
 * in the JSON status and the logs.
 */
export function renderMetrics(metrics: ProxyMetrics): string {
  const lines = [
    '# HELP ostia_proxy_active_connections Currently open relay connections.',
    '# TYPE ostia_proxy_active_connections gauge',
    'ostia_proxy_active_connections ' + metrics.activeConnections,
    '# HELP ostia_proxy_connections_total Relay connections accepted since start.',
    '# TYPE ostia_proxy_connections_total counter',
    'ostia_proxy_connections_total ' + metrics.totalConnections,
    '# HELP ostia_proxy_bytes_from_client_total Bytes relayed from clients to the upstream.',
    '# TYPE ostia_proxy_bytes_from_client_total counter',
    'ostia_proxy_bytes_from_client_total ' + metrics.bytesFromClient,
    '# HELP ostia_proxy_bytes_to_client_total Bytes relayed from the upstream to clients.',
    '# TYPE ostia_proxy_bytes_to_client_total counter',
    'ostia_proxy_bytes_to_client_total ' + metrics.bytesToClient,
    '# HELP ostia_proxy_last_error Whether the last relay recorded an error.',
    '# TYPE ostia_proxy_last_error gauge',
    'ostia_proxy_last_error ' + (metrics.lastError === null ? 0 : 1),
    '# HELP ostia_proxy_uptime_seconds Seconds since the proxy process started.',
    '# TYPE ostia_proxy_uptime_seconds gauge',
    'ostia_proxy_uptime_seconds ' + metrics.uptimeSeconds,
  ];
  return lines.join('\n') + '\n';
}

export function describeError(error: unknown): string {
  if (error instanceof AggregateError) return error.errors.map(describeError).join('; ');
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? `${error.message} (${code})` : error.message;
  }
  if (typeof error === 'string' && error.trim() !== '') return error;
  const printed = Bun.inspect(error);
  return printed === 'undefined' ? 'unknown error' : printed;
}
