import { timingSafeEqual } from 'node:crypto';
import { createConnection } from 'node:net';
import { renderMetrics, type Metrics } from './metrics';

/** JSON status endpoint the control API reads through `GET /proxy/status`. */
export type StatusServer = ReturnType<typeof Bun.serve>;

export const STATUS_PATH = '/proxy/status';
export const HEALTH_PATH = '/health';
export const METRICS_PATH = '/metrics';

function authorized(request: Request, token: string | null): boolean {
  if (token === null) return true;
  const given =
    request.headers.get('x-proxy-status-token') ?? new URL(request.url).searchParams.get('token');
  if (given === null) return false;
  const actual = Buffer.from(given);
  const expected = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function serveStatus(
  metrics: Metrics,
  hostname: string,
  port: number,
  token: string | null = null,
  target?: { host: string; port: number },
): StatusServer {
  let check: Promise<{ reachable: boolean; checkedAt: string }> | undefined;
  let expires = 0;
  const upstream = () => {
    if (!target) return undefined;
    if (!check || Date.now() >= expires) {
      expires = Date.now() + 15_000;
      check = probe(target);
    }
    return check;
  };
  return Bun.serve({
    hostname,
    port,
    routes: {
      [STATUS_PATH]: async (request: Request) => {
        if (!authorized(request, token)) return new Response('Unauthorized', { status: 401 });
        const result =
          new URL(request.url).searchParams.get('probe') === '1' ? await upstream() : undefined;
        return Response.json({ ...metrics.snapshot(), ...(result ? { upstream: result } : {}) });
      },
      [HEALTH_PATH]: (request: Request) => {
        if (!authorized(request, token)) return new Response('Unauthorized', { status: 401 });
        return Response.json({
          status: 'ok',
          uptimeSeconds: metrics.snapshot().uptimeSeconds,
        });
      },
      [METRICS_PATH]: (request: Request) => {
        if (!authorized(request, token)) return new Response('Unauthorized', { status: 401 });
        return new Response(renderMetrics(metrics.snapshot()), {
          headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
        });
      },
    },
    fetch: () => new Response('Not found', { status: 404 }),
  });
}

function probe(target: {
  host: string;
  port: number;
}): Promise<{ reachable: boolean; checkedAt: string }> {
  return new Promise((resolve) => {
    const socket = createConnection(target);
    const finish = (reachable: boolean) => {
      socket.destroy();
      resolve({ reachable, checkedAt: new Date().toISOString() });
    };
    socket.setTimeout(1500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}
