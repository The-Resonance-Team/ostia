import { SentryApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type SentryFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Sentry API root (Bearer auth token). */
export const SENTRY_API_BASE = 'https://sentry.io/api/0';

export type SentryRequest = {
  readonly fetchImpl: SentryFetch;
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
    if (typeof record.detail === 'string' && record.detail !== '') return record.detail;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One Sentry API request with a Bearer auth token.
 *
 * Every failure is classified: 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function sentryJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs,
  init,
}: SentryRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Sentry did not answer in time', 'TimeoutError'));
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
      throw new SentryApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new SentryApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof SentryApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new SentryApiError('timeout', `${operation} timed out`, { cause: error });
    throw new SentryApiError('network', `${operation} could not reach Sentry`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The next page URL of a Sentry Link header, or undefined on the last page.
 *
 * Sentry keeps `rel="next"` on the last page but marks it `results="false"`,
 * so the results flag decides, not the relation.
 */
export function nextPageUrl(link: string | null): string | undefined {
  if (link === null) return undefined;
  for (const entry of link.split(',')) {
    const match = /<(?<url>[^>]+)>;\s*rel="next"/u.exec(entry.trim());
    if (match === null) continue;
    if (/results="false"/u.test(entry)) return undefined;
    return match.groups?.url;
  }
  return undefined;
}
