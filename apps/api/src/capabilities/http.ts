import {
  cloudflareFetch,
  confirmCloudflareAccess,
  isCloudflareAuthRejection,
  orderCloudflareCandidates,
  type CloudflareAuth,
} from '../credentials/cloudflare-auth';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * A Provider answered with an HTTP error status.
 *
 * Carries the status so the router can tell a quota failure (429) from any
 * other Provider failure without parsing the message.
 */
export class ProviderHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
  }
}

/**
 * Parse a JSON answer, surfacing the status and the Provider's own message on
 * failure - never a silent empty result.
 *
 * A non-2xx status throws a ProviderHttpError with that status; a 2xx answer
 * that is not JSON is an error too, not an undefined success.
 */
export async function jsonResult<T>(response: Response, operation: string): Promise<T> {
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new ProviderHttpError(
      `${operation} failed with ${response.status} ${response.statusText}: ${errorMessage(body)}`,
      response.status,
    );
  }
  if (body === undefined) {
    throw new Error(`${operation} failed: the answer was not JSON`);
  }
  return body as T;
}

/**
 * The Provider's error message from a JSON error body, in its own words.
 *
 * The first string error field wins - `error`, `message` or `detail` - and a
 * nested object is searched too, so `{ error: { message } }` is not lost.
 */
export function errorMessage(body: unknown): string {
  if (typeof body === 'string' && body.length > 0) return body;
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail'] as const) {
      const value = record[key];
      if (typeof value === 'string' && value.length > 0) return value;
      if (typeof value === 'object' && value !== null) {
        const nested = errorMessage(value);
        if (nested !== 'no error message') return nested;
      }
    }
  }
  return 'no error message';
}

/** The percentage of an allowance left, 0-100; unknown when the limit is not positive. */
export function headroomPercent(used: number, limit: number): number | 'unknown' {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 'unknown';
  // Floor, not round: never overstate the allowance left (fail-closed).
  const headroom = Math.floor(((limit - used) / limit) * 100);
  return Math.min(100, Math.max(0, headroom));
}

/** The pagination metadata of a Cloudflare list answer. */
export type CloudflareResultInfo = {
  readonly cursor?: string;
  readonly page?: number;
  readonly per_page?: number;
  readonly count?: number;
  readonly total_count?: number;
  readonly total_pages?: number;
};

/** One page of a Cloudflare API list answer. */
export type CloudflarePage<T> = {
  readonly result: T;
  readonly resultInfo?: CloudflareResultInfo;
};

type CloudflareEnvelope<T> = {
  readonly success: boolean;
  readonly result: T;
  readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
  readonly result_info?: CloudflareResultInfo;
};

/**
 * GET one Cloudflare API page with a Bearer token.
 *
 * A non-2xx status or `success: false` surfaces the status and the Provider's
 * own error messages - never a silent empty result.
 */
export async function cloudflarePage<T>(
  fetchImpl: FetchLike,
  url: string,
  auth: CloudflareAuth,
  operation: string,
  init?: RequestInit,
): Promise<CloudflarePage<T>> {
  const response = await cloudflareFetch(fetchImpl, auth, operation, (apiToken) => {
    const headers = init?.headers
      ? new Headers(init.headers)
      : { authorization: `Bearer ${apiToken}` };
    if (headers instanceof Headers) headers.set('authorization', `Bearer ${apiToken}`);
    return [url, { ...init, headers }];
  });
  const body = (await response.json().catch(() => undefined)) as CloudflareEnvelope<T> | undefined;
  const errors = body?.errors
    ?.map(({ code, message }) => [code, message].filter((part) => part !== undefined).join(' '))
    .join('; ');
  if (!response.ok || body === undefined || !body.success) {
    throw new ProviderHttpError(
      `${operation} failed with ${response.status} ${response.statusText}: ${errors || 'no error message'}`,
      response.status,
    );
  }
  confirmCloudflareAccess(response);
  return { result: body.result, resultInfo: body.result_info };
}

/** Keep one identity for a paginated list. Restart at page one after a rejection. */
export async function cloudflarePages<T>(
  auth: CloudflareAuth,
  list: (auth: CloudflareAuth) => Promise<T>,
  operation?: string,
): Promise<T> {
  if (typeof auth === 'string') return list(auth);
  const ordered = operation === undefined ? auth : orderCloudflareCandidates(auth, operation);
  let rejected: ProviderHttpError | undefined;
  for (const candidate of ordered) {
    try {
      return await list([candidate]);
    } catch (error) {
      if (!(error instanceof ProviderHttpError) || !isCloudflareAuthRejection(error.status))
        throw error;
      rejected = error;
    }
  }
  throw rejected ?? new Error('No Cloudflare token is configured for this operation');
}

/**
 * The next page's URL from a Sentry `Link` header, or undefined when the last
 * page has been read (`rel="next"` absent or `results="false"`).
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

/**
 * One caller-controlled URL path segment, encoded, for a value that may hold
 * `/` (a model name like `@cf/meta/llama`): each `/`-separated part is encoded
 * on its own, so a part never becomes `..` or `.` and the value cannot climb
 * out of its position.
 *
 * An empty segment (or an empty part) is rejected too.
 */
export function pathSegment(value: string, what: string): string {
  if (value === '') {
    throw new Error(`${what} "" is not a valid path segment`);
  }
  return value
    .split('/')
    .map((part) => {
      if (part === '' || part === '.' || part === '..') {
        throw new Error(`${what} "${value}" is not a valid path segment`);
      }
      return encodeURIComponent(part);
    })
    .join('/');
}

/**
 * One caller-controlled URL path segment that must be a plain identifier:
 * {@link pathSegment}, and also rejected when it holds `/` or `\`.
 */
export function identifierSegment(value: string, what: string): string {
  if (/[/\\]/u.test(value)) {
    throw new Error(`${what} "${value}" is not a valid path segment`);
  }
  return pathSegment(value, what);
}
