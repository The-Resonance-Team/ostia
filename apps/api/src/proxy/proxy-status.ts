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

/** The proxy metrics plus the Workspace this request is scoped to. */
export type WorkspaceProxyStatus = ProxyStatus & {
  workspace: { id: string; slug: string };
};

/** Where the proxy's status endpoint listens (see docs/runbooks/proxy.md). */
export function proxyStatusUrl(env: Record<string, string | undefined> = process.env): string {
  return env.PROXY_STATUS_URL ?? 'http://127.0.0.1:3308/proxy/status';
}

/**
 * The status URL and its authentication header. The token is a deployment
 * secret: it stays on the server and never reaches the browser.
 */
export function proxyStatusRequest(env: Record<string, string | undefined> = process.env): {
  url: URL;
  headers: Record<string, string>;
} {
  const token = env.PROXY_STATUS_TOKEN;
  return {
    url: new URL(proxyStatusUrl(env)),
    headers: token ? { 'x-proxy-status-token': token } : {},
  };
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
