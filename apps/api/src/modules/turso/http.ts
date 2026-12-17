import { TursoApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type TursoFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Turso Platform API root (Bearer platform token). */
export const TURSO_API_BASE = 'https://api.turso.tech';

export type TursoRequest = {
  readonly fetchImpl: TursoFetch;
  readonly apiToken: string;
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
    if (typeof record.error === 'string' && record.error !== '') return record.error;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One Turso API request with a Bearer platform token.
 *
 * 401/403 are rejections; a rate limit, timeout, unreadable body, upstream
 * fault or network failure is ambiguous.
 */
export async function tursoJson<T>({
  fetchImpl,
  apiToken,
  url,
  operation,
  timeoutMs,
  init,
}: TursoRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Turso did not answer in time', 'TimeoutError'));
  }, timeoutMs ?? 15_000);
  try {
    const response = await fetchImpl(url, {
      ...init,
      headers: {
        authorization: `Bearer ${apiToken}`,
        accept: 'application/json',
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await errorText(response);
      throw new TursoApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new TursoApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof TursoApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new TursoApiError('timeout', `${operation} timed out`, { cause: error });
    throw new TursoApiError('network', `${operation} could not reach Turso`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}
