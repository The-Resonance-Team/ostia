import { CONTROL_API_URL } from '@/lib/control-api';

/** Metrics served by `GET /proxy/status` on the control center API. */
export type ProxyStatus = {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  lastError: string | null;
  target: string | null;
  uptimeSeconds: number;
  /** The Workspace the API scoped this view to. */
  workspace?: { id: string; slug: string };
};

/**
 * The proxy's metrics, or `null` when the API or the proxy is unreachable.
 *
 * A missing proxy is not a page error: the card says offline while the rest of
 * the dashboard keeps working.
 */
export async function getProxyStatus(signal?: AbortSignal): Promise<ProxyStatus | null> {
  try {
    const response = await fetch(`${CONTROL_API_URL}/proxy/status`, {
      cache: 'no-store',
      credentials: 'include',
      signal,
    });
    if (!response.ok) return null;
    return (await response.json()) as ProxyStatus;
  } catch {
    return null;
  }
}
