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
