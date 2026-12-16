import { createEmulator, type Emulator, type SeedConfig } from 'emulate';

/** One request the emulator answered, as the adapter sent it. */
export type EmulatedRequest = {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | null;
  readonly accept: string | null;
};

/** A fetch that also accepts the URL and Request forms the Nest HttpClient passes. */
export type RewritingFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** A running emulate service standing in for one Provider's API. */
export type EmulateServer = {
  /** The local origin the emulator listens on. */
  readonly origin: string;
  /** A fetch that rewrites the real Provider origin to this server. */
  readonly fetch: RewritingFetch;
  /** The requests the emulator answered, oldest first. */
  readonly requests: EmulatedRequest[];
  /** Replays the seed data and clears the request log. */
  reset(): void;
  stop(): Promise<void>;
};

/**
 * Starts one emulate service on a free loopback port and returns a fetch that
 * reaches it: the adapter still builds its real Provider URLs, the emulator
 * answers them.
 *
 * `origins` is every Provider origin the adapter may call; an unexpected
 * origin throws instead of silently reaching the network. The request log
 * records what the emulator saw (method, path, Authorization and Accept), so a
 * test can prove which Account's Credentials each call carried even when the
 * emulator does not scope its data by token.
 */
export async function serveEmulator(options: {
  readonly service: 'vercel' | 'github' | 'resend' | 'mongoatlas';
  readonly origins: readonly string[];
  readonly seed?: SeedConfig;
}): Promise<EmulateServer> {
  const emulator: Emulator = await createEmulator({
    service: options.service,
    port: 0,
    seed: options.seed,
  });
  const requests: EmulatedRequest[] = [];
  const fetchImpl: RewritingFetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (!options.origins.includes(url.origin)) {
      throw new Error(`serveEmulator(${options.service}) got an unexpected origin: ${url.origin}`);
    }
    const headers = new Headers(init?.headers);
    requests.push({
      method: init?.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      authorization: headers.get('authorization'),
      accept: headers.get('accept'),
    });
    return fetch(`${emulator.url}${url.pathname}${url.search}`, init);
  };
  return {
    origin: emulator.url,
    fetch: fetchImpl,
    requests,
    reset: () => {
      emulator.reset();
      requests.length = 0;
    },
    stop: () => emulator.close(),
  };
}
