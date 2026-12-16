import type { FetchLike } from '../../src/capabilities/http';

/** A local HTTP server standing in for one Provider's API. */
export type FakeServer = {
  /** The local origin the fake listens on. */
  readonly origin: string;
  /** A fetch that rewrites the real Provider origin to this server. */
  readonly fetch: FetchLike;
  /** The requests the fake answered, oldest first. */
  readonly requests: { method: string; path: string }[];
  stop(): void;
};

/**
 * Serves `handler` on a free loopback port and returns a fetch that reaches
 * it: the adapter still builds its real Provider URLs, the fake answers them.
 */
export function serveFake(
  handler: (request: Request, url: URL) => Response | Promise<Response>,
): FakeServer {
  const requests: { method: string; path: string }[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url);
      requests.push({ method: request.method, path: url.pathname });
      return handler(request, url);
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    origin,
    requests,
    fetch: (input, init) => {
      const url = new URL(typeof input === 'string' ? input : String(input));
      return fetch(`${origin}${url.pathname}${url.search}`, init as RequestInit);
    },
    stop: () => server.stop(true),
  };
}

/** A JSON answer with the given status. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
