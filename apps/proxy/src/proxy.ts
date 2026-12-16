import type { ProxyConfig } from './config';
import { type Connection, Metrics } from './metrics';
import { serveStatus, type StatusServer } from './status';

/**
 * Pause the source once this much data waits for the destination, and resume
 * it once the backlog drains. A socket write is unbuffered: it can accept fewer
 * bytes than given, so the rest waits for the destination's drain event.
 */
const HIGH_WATER = 1 << 20;

/** One direction of a relay: a source socket feeding a destination socket. */
type Pump = {
  source: Bun.Socket<unknown>;
  destination: Bun.Socket<unknown>;
  queue: Uint8Array[];
  queued: number;
  paused: boolean;
};

/** State shared by one relay connection's two sockets. */
type Relay = {
  pair: Connection;
  upstream?: Bun.Socket;
  clientToTarget: Pump;
  targetToClient: Pump;
  closed: boolean;
};

export type ProxyServer = {
  readonly port: number;
  readonly target: string;
  metrics: Metrics;
  status: StatusServer | null;
  stop(): void;
};

/**
 * Start the transparent TCP relay. Every client connection gets its own
 * upstream connection to the MySQL target; bytes flow both ways untouched, so
 * the MySQL handshake and authentication pass through the proxy unchanged.
 */
export function startProxy(config: ProxyConfig): ProxyServer {
  const metrics = new Metrics();
  const relays = new Set<Relay>();
  const target = `${config.targetHost}:${config.targetPort}`;
  metrics.setTarget(target);

  /**
   * Close both sockets of a relay once. The first close ends the pair; the
   * peer's later close event is ignored, so the active count drops exactly once.
   */
  const finish = (relay: Relay, abort = false): void => {
    if (relay.closed) return;
    relay.closed = true;
    relays.delete(relay);
    metrics.close(relay.pair);
    if (abort) {
      relay.clientToTarget.source.terminate();
      relay.upstream?.terminate();
    } else {
      relay.clientToTarget.source.end();
      relay.upstream?.end();
    }
  };

  const listener = Bun.listen<Relay>({
    hostname: config.hostname,
    port: config.port,
    socket: {
      async open(client) {
        // Hold the client until the target accepts: a MySQL client speaks
        // first, and its handshake bytes must not be lost.
        client.pause();
        const relay: Relay = {
          pair: metrics.open(),
          clientToTarget: createPump(client, client),
          targetToClient: createPump(client, client),
          closed: false,
        };
        relays.add(relay);
        client.data = relay;
        try {
          const upstream = await Bun.connect({
            hostname: config.targetHost,
            port: config.targetPort,
            socket: {
              data(_upstream, data) {
                metrics.countToClient(data.byteLength);
                send(relay.targetToClient, data);
              },
              drain() {
                flush(relay.clientToTarget);
              },
              close() {
                finish(relay);
              },
              error(_upstream, error) {
                metrics.recordError(error);
              },
            },
          });
          if (relay.closed) {
            upstream.terminate();
            return;
          }
          relay.upstream = upstream;
          relay.clientToTarget.destination = upstream;
          relay.targetToClient.source = upstream;
          client.resume();
        } catch (error) {
          metrics.recordError(error);
          finish(relay, true);
        }
      },
      data(client, data) {
        metrics.countFromClient(data.byteLength);
        send(client.data.clientToTarget, data);
      },
      drain(client) {
        flush(client.data.targetToClient);
      },
      close(client) {
        finish(client.data);
      },
      error(client, error) {
        metrics.recordError(error);
      },
    },
  });

  const status =
    config.metricsPort === null
      ? null
      : serveStatus(metrics, config.metricsHostname, config.metricsPort, config.statusToken, {
          host: config.targetHost,
          port: config.targetPort,
        });

  return {
    port: listener.port,
    target,
    metrics,
    status,
    stop() {
      listener.stop(true);
      status?.stop(true);
      for (const relay of relays) finish(relay, true);
    },
  };
}

function createPump(source: Bun.Socket<unknown>, destination: Bun.Socket<unknown>): Pump {
  return { source, destination, queue: [], queued: 0, paused: false };
}

/** Queue `chunk` for the pump's destination and write what it accepts now. */
function send(pump: Pump, chunk: Uint8Array): void {
  pump.queue.push(chunk);
  pump.queued += chunk.byteLength;
  flush(pump);
  if (!pump.paused && pump.queued >= HIGH_WATER) {
    pump.paused = true;
    pump.source.pause();
  }
}

/** Write queued chunks until the destination is full again. */
function flush(pump: Pump): void {
  while (pump.queue.length > 0) {
    const chunk = pump.queue[0];
    const written = pump.destination.write(chunk);
    if (written < 0) {
      pump.queue.length = 0;
      pump.queued = 0;
      return;
    }
    if (written === 0) return;
    if (written < chunk.byteLength) {
      pump.queue[0] = chunk.subarray(written);
      pump.queued -= written;
      return;
    }
    pump.queue.shift();
    pump.queued -= chunk.byteLength;
  }
  if (pump.paused) {
    pump.paused = false;
    pump.source.resume();
  }
}
