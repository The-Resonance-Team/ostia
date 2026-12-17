import { GithubApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type GithubFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The GitHub REST API root (Bearer token). */
export const GITHUB_API_BASE = 'https://api.github.com';

/** The REST API version every request pins. */
export const GITHUB_API_VERSION = '2026-03-10';

export type GithubRequest = {
  readonly fetchImpl: GithubFetch;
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
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One GitHub REST request with a Bearer token.
 *
 * Every failure is classified: 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function githubJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs,
  init,
}: GithubRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('GitHub did not answer in time', 'TimeoutError'));
  }, timeoutMs ?? 15_000);
  try {
    const response = await fetchImpl(url, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': GITHUB_API_VERSION,
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await errorText(response);
      throw new GithubApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new GithubApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof GithubApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new GithubApiError('timeout', `${operation} timed out`, { cause: error });
    throw new GithubApiError('network', `${operation} could not reach GitHub`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}
