import { VercelApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type VercelFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Vercel API root (Bearer access token). */
export const VERCEL_API_BASE = 'https://api.vercel.com';

export type VercelRequest = {
  readonly fetchImpl: VercelFetch;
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

/** Vercel's error body is `{ error: { code, message } }`; fall back to the status. */
async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    const error = record.error;
    if (typeof error === 'object' && error !== null) {
      const nested = error as Record<string, unknown>;
      if (typeof nested.message === 'string' && nested.message !== '') return nested.message;
    }
    if (typeof record.message === 'string' && record.message !== '') return record.message;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One Vercel API request with a Bearer token.
 *
 * Every failure is classified: 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function vercelJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs,
  init,
}: VercelRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Vercel did not answer in time', 'TimeoutError'));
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
      throw new VercelApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new VercelApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof VercelApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new VercelApiError('timeout', `${operation} timed out`, { cause: error });
    throw new VercelApiError('network', `${operation} could not reach Vercel`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/** The team and project scope as Vercel's query parameters. */
export function vercelScopeQuery(scope: {
  teamId?: string;
  projectId?: string;
}): Record<string, string> {
  return {
    ...(scope.teamId === undefined ? {} : { teamId: scope.teamId }),
    ...(scope.projectId === undefined ? {} : { projectId: scope.projectId }),
  };
}
