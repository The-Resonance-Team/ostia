import { SupabaseApiError, supabaseStatusKind } from './errors';
import { SUPABASE_PROJECT_REF_PATTERN } from './scope';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type SupabaseFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Supabase Management API root (Bearer access token). */
export const SUPABASE_API_BASE = 'https://api.supabase.com/v1';

type RequestBase = {
  readonly fetchImpl: SupabaseFetch;
  readonly operation: string;
  readonly surface: string;
  readonly timeoutMs?: number;
};

async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
    if (typeof record.error === 'string' && record.error !== '') return record.error;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/** One request with a timeout, classifying every failure kind. */
async function classified(
  base: Pick<RequestBase, 'operation' | 'surface' | 'timeoutMs'>,
  run: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Supabase did not answer in time', 'TimeoutError'));
  }, base.timeoutMs ?? 15_000);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (error instanceof SupabaseApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new SupabaseApiError('timeout', `${base.operation} timed out`, {
        surface: base.surface,
        cause: error,
      });
    throw new SupabaseApiError('network', `${base.operation} could not reach Supabase`, {
      surface: base.surface,
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

export type SupabaseManagementRequest = RequestBase & {
  readonly url: string;
  readonly accessToken: string;
  readonly init?: RequestInit;
};

/**
 * One Management API request with a Bearer access token.
 *
 * 401/403 are rejections; a rate limit, timeout, unreadable body, upstream
 * fault or network failure is ambiguous.
 */
export async function supabaseJson<T>({
  fetchImpl,
  url,
  accessToken,
  operation,
  surface,
  timeoutMs,
  init,
}: SupabaseManagementRequest): Promise<{ value: T; response: Response }> {
  const response = await classified({ operation, surface, timeoutMs }, (signal) =>
    fetchImpl(url, {
      ...init,
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal,
    }),
  );
  if (!response.ok) {
    const detail = await errorText(response);
    throw new SupabaseApiError(
      supabaseStatusKind(response.status),
      `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
      { status: response.status, surface },
    );
  }
  try {
    return { value: (await response.json()) as T, response };
  } catch {
    throw new SupabaseApiError('malformed', `${operation} returned an unreadable answer`, {
      surface,
    });
  }
}

/** The storage data-plane origin of one project; the ref is validated here again. */
export function supabaseStorageOrigin(projectRef: string): string {
  if (!SUPABASE_PROJECT_REF_PATTERN.test(projectRef))
    throw new SupabaseApiError('malformed', 'Invalid Supabase project reference.', {
      surface: 'storage',
    });
  return `https://${projectRef}.supabase.co/storage/v1`;
}

export type SupabaseStorageRequest = RequestBase & {
  readonly projectRef: string;
  readonly serviceKey: string;
  /** The path after `/storage/v1`, e.g. `/bucket`. */
  readonly path: string;
  readonly init?: RequestInit;
};

/**
 * One storage data-plane request with the service key.
 *
 * The origin is derived from the validated project reference, redirects are
 * refused and the key never travels to another host.
 */
export async function supabaseStorage({
  fetchImpl,
  projectRef,
  serviceKey,
  path,
  operation,
  surface,
  timeoutMs,
  init,
}: SupabaseStorageRequest): Promise<Response> {
  const url = supabaseStorageOrigin(projectRef) + path;
  const response = await classified({ operation, surface, timeoutMs }, (signal) =>
    fetchImpl(url, {
      ...init,
      redirect: 'error',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal,
    }),
  );
  if (!response.ok) {
    const detail = await errorText(response);
    throw new SupabaseApiError(
      supabaseStatusKind(response.status),
      `${operation} failed with ${response.status}: ${detail}`,
      { status: response.status, surface },
    );
  }
  return response;
}
