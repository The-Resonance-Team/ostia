import { GrafanaCloudApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type GrafanaCloudFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Grafana Cloud (grafana.com) API root, org-scoped (Bearer token). */
export const GRAFANA_CLOUD_API_BASE = 'https://grafana.com/api';

export type GrafanaCloudRequest = {
  readonly fetchImpl: GrafanaCloudFetch;
  readonly token: string;
  readonly url: string;
  readonly operation: string;
  readonly timeoutMs?: number;
  readonly init?: RequestInit;
};

function failureKind(status: number) {
  if (status === 401) return 'unauthorized' as const;
  if (status === 403) return 'forbidden' as const;
  if (status === 429) return 'rate-limited' as const;
  return 'upstream' as const;
}

async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
    if (typeof record.code === 'string' && record.code !== '') return record.code;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One Grafana Cloud API request with a Bearer token.
 *
 * Every failure is classified: 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function grafanaCloudJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs,
  init,
}: GrafanaCloudRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Grafana Cloud did not answer in time', 'TimeoutError'));
  }, timeoutMs ?? 15_000);
  try {
    const response = await fetchImpl(url, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await errorText(response);
      throw new GrafanaCloudApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new GrafanaCloudApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof GrafanaCloudApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new GrafanaCloudApiError('timeout', `${operation} timed out`, { cause: error });
    throw new GrafanaCloudApiError('network', `${operation} could not reach Grafana Cloud`, {
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}
