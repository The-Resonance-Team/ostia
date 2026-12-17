import { UpstashApiError } from './errors';
import { readUpstashEndpoint, type UpstashScope } from './scope';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type UpstashFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Upstash Developer API root. */
export const UPSTASH_API_BASE = 'https://api.upstash.com/v2';

/** HTTP Basic auth: the account email is the user, the Developer API key the password. */
export function basicAuth(email: string, apiKey: string): string {
  return `Basic ${Buffer.from(`${email}:${apiKey}`).toString('base64')}`;
}

type RequestBase = {
  readonly fetchImpl: UpstashFetch;
  readonly operation: string;
  readonly service: string;
  readonly timeoutMs?: number;
  readonly date?: Date;
};

function failureKind(status: number) {
  if (status === 401) return 'unauthorized' as const;
  if (status === 403) return 'forbidden' as const;
  if (status === 429) return 'rate-limited' as const;
  return 'upstream' as const;
}

/** Run one request with a timeout, classifying every failure kind. */
async function classified<T>(
  base: Pick<RequestBase, 'operation' | 'service' | 'timeoutMs'>,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Upstash did not answer in time', 'TimeoutError'));
  }, base.timeoutMs ?? 15_000);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (error instanceof UpstashApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new UpstashApiError('timeout', `${base.operation} timed out`, {
        service: base.service,
        cause: error,
      });
    throw new UpstashApiError('network', `${base.operation} could not reach Upstash`, {
      service: base.service,
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error === 'string' && record.error !== '') return record.error;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
  }
  return `HTTP ${response.status}`;
}

export type UpstashManagementRequest = RequestBase & {
  readonly url: string;
  readonly email: string;
  readonly apiKey: string;
  readonly init?: RequestInit;
};

/**
 * One Developer API request with Basic auth.
 *
 * Every failure is classified: 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function upstashManagementJson<T>({
  fetchImpl,
  url,
  email,
  apiKey,
  operation,
  service,
  timeoutMs,
  init,
}: UpstashManagementRequest): Promise<{ value: T; response: Response }> {
  const response = await classified({ operation, service, timeoutMs }, (signal) =>
    fetchImpl(url, {
      ...init,
      headers: {
        authorization: basicAuth(email, apiKey),
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init?.headers as Record<string, string> | undefined),
      },
      signal,
    }),
  );
  if (!response.ok) {
    const detail = await errorText(response);
    throw new UpstashApiError(failureKind(response.status), `${operation} failed: ${detail}`, {
      status: response.status,
      service,
    });
  }
  try {
    return { value: (await response.json()) as T, response };
  } catch {
    throw new UpstashApiError('malformed', `${operation} returned an unreadable answer`, {
      service,
    });
  }
}

export type UpstashDataRequest = RequestBase & {
  readonly endpoint: string;
  readonly token: string;
  /** The command path, URL-encoded by the caller, e.g. `get/key`. */
  readonly path: string;
  readonly command: string;
  readonly body?: string;
};

export type UpstashDataAnswer<T> = {
  readonly result?: T;
  readonly error?: string;
};

/**
 * One Redis REST command with a Bearer token.
 *
 * The endpoint is validated as an Upstash host before the token is attached,
 * so a token never leaves for another host. An HTTP error, or a 200 with an
 * `error` field, is an error - never a silent null result.
 * https://upstash.com/docs/redis/features/restapi
 */
export async function upstashDataCommand<T>({
  fetchImpl,
  endpoint,
  token,
  path,
  command,
  operation,
  service,
  timeoutMs,
  body,
}: UpstashDataRequest): Promise<UpstashDataAnswer<T>> {
  const host = readUpstashEndpoint(endpoint);
  const response = await classified({ operation, service, timeoutMs }, (signal) =>
    fetchImpl(`https://${host}/${path}`, {
      // Only a read travels as a GET; a write or delete is a POST, as Hub sent it.
      method: command === 'GET' ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }),
      },
      ...(body === undefined ? {} : { body }),
      signal,
      redirect: 'error',
    }),
  );
  const answer = (await response.json().catch(() => undefined)) as UpstashDataAnswer<T> | undefined;
  if (!response.ok)
    throw new UpstashApiError(
      failureKind(response.status),
      `${operation} failed with ${response.status}: ${answer?.error ?? 'no error message'}`,
      { status: response.status, service },
    );
  if (answer?.error !== undefined)
    throw new UpstashApiError('upstream', `${operation} failed: ${answer.error}`, { service });
  return answer ?? {};
}

/** One page of a Redis database list, trimmed to non-secret fields. */
export type UpstashDatabaseRow = {
  readonly database_id: string;
  readonly database_name: string;
  readonly database_type?: string;
  readonly region?: string;
  readonly state?: string;
  readonly type?: string;
  readonly endpoint?: string;
  readonly primary_region?: string;
};

/** Every Redis database in one Upstash account. */
export async function listUpstashDatabases(
  base: Omit<UpstashManagementRequest, 'url' | 'operation' | 'service'>,
  service = 'redis',
): Promise<readonly UpstashDatabaseRow[]> {
  const { value } = await upstashManagementJson<readonly UpstashDatabaseRow[]>({
    ...base,
    url: `${UPSTASH_API_BASE}/redis/databases`,
    operation: 'Upstash Redis database list',
    service,
  });
  if (!Array.isArray(value))
    throw new UpstashApiError('malformed', 'Upstash Redis database list returned no list', {
      service,
    });
  return value;
}

export type { UpstashScope };
