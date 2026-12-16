/** Metrics reported by the data-plane proxy's status endpoint. */
export type ProxyStatus = {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  lastError: string | null;
  target: string | null;
  uptimeSeconds: number;
  upstream?: { reachable: boolean; checkedAt: string };
};

/** Where the proxy's status endpoint listens (see control/proxy/README.md). */
export function proxyStatusUrl(env: Record<string, string | undefined> = process.env): string {
  return env.PROXY_STATUS_URL ?? 'http://127.0.0.1:3308/proxy/status';
}

/** Address displayed in Settings. Authentication stays inside the API. */
export function publicProxyStatusUrl(): string {
  try {
    const { origin, pathname } = new URL(proxyStatusUrl());
    return `${origin}${pathname}`;
  } catch {
    return 'Unavailable';
  }
}
