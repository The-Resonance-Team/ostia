import { isRecord } from '../../../record';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type CloudflareFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Why a Cloudflare call failed.
 *
 * `unauthorized` and `forbidden` are explicit permission rejections: the
 * provider answered 401/403. `rate-limited`, `timeout`, `malformed`,
 * `upstream` and `network` are ambiguous: the provider did not say the token
 * lacks permission, so they must never be reported as a rejection.
 */
export type CloudflareFailureKind =
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limited'
  | 'timeout'
  | 'malformed'
  | 'upstream'
  | 'network'
  | 'no-accounts';

/** A classified Cloudflare API failure. The message never contains a token. */
export class CloudflareApiError extends Error {
  readonly kind: CloudflareFailureKind;
  readonly status?: number;

  constructor(
    kind: CloudflareFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'CloudflareApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Cloudflare rejected the token or its permission. */
export function isCloudflarePermissionRejection(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isCloudflareAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    (error.kind === 'rate-limited' ||
      error.kind === 'timeout' ||
      error.kind === 'malformed' ||
      error.kind === 'upstream' ||
      error.kind === 'network')
  );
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

/** One page of a Cloudflare API answer. */
export type CloudflarePage<T> = {
  readonly result: T;
  readonly resultInfo?: CloudflareResultInfo;
};

type CloudflareEnvelope<T> = {
  readonly success?: boolean;
  readonly result?: T;
  readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
  readonly result_info?: CloudflareResultInfo;
};

/** The Provider's own error text from a Cloudflare envelope. */
function errorText(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.errors)) return 'no error message';
  const text = body.errors
    .filter(isRecord)
    .map(({ code, message }) =>
      [code === undefined ? undefined : code, message]
        .filter((part) => part !== undefined)
        .join(' '),
    )
    .join('; ');
  return text || 'no error message';
}

export type CloudflareRequestInput = {
  readonly fetchImpl: CloudflareFetch;
  readonly url: string;
  readonly token: string;
  readonly operation: string;
  readonly init?: RequestInit;
  /** How long Cloudflare may take before the call is an ambiguous timeout. */
  readonly timeoutMs?: number;
};

/**
 * One Cloudflare API request with a Bearer token.
 *
 * Every failure is classified: an HTTP 401/403 is an explicit rejection, a
 * rate limit, timeout, unparseable body or upstream fault is ambiguous. The
 * caller decides what to report; this function never treats an unclear answer
 * as a permission problem.
 */
export async function cloudflareRequest<T>({
  fetchImpl,
  url,
  token,
  operation,
  init,
  timeoutMs = 15_000,
}: CloudflareRequestInput): Promise<CloudflarePage<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Cloudflare did not answer in time', 'TimeoutError'));
  }, timeoutMs);
  const outer = init?.signal;
  let outerAborted = false;
  const onAbort = () => {
    outerAborted = true;
    controller.abort(outer?.reason);
  };
  if (outer) {
    if (outer.aborted) onAbort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token}`);
  if (!headers.has('accept')) headers.set('accept', 'application/json');
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, headers, signal: controller.signal });
  } catch (error) {
    if (timedOut)
      throw new CloudflareApiError(
        'timeout',
        `${operation} did not answer in time. The result is unknown; try again.`,
        { cause: error },
      );
    if (outerAborted) throw error;
    throw new CloudflareApiError(
      'network',
      `${operation} could not reach Cloudflare. The result is unknown; try again.`,
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }

  const status = response.status;
  let body: CloudflareEnvelope<T> | undefined;
  try {
    body = (await response.json()) as CloudflareEnvelope<T>;
  } catch {
    body = undefined;
  }
  if (status === 401)
    throw new CloudflareApiError(
      'unauthorized',
      `${operation} was rejected: Cloudflare did not accept the token (401).`,
      { status },
    );
  if (status === 403)
    throw new CloudflareApiError(
      'forbidden',
      `${operation} was denied: the token lacks permission (403).`,
      { status },
    );
  if (status === 429)
    throw new CloudflareApiError(
      'rate-limited',
      `${operation} was rate limited (429). The result is unknown; try again later.`,
      { status },
    );
  if (status >= 500)
    throw new CloudflareApiError(
      'upstream',
      `${operation} failed upstream (${status}): ${errorText(body)}.`,
      { status },
    );
  if (!response.ok)
    throw new CloudflareApiError(
      'upstream',
      `${operation} failed with ${status}: ${errorText(body)}.`,
      { status },
    );
  if (body === undefined)
    throw new CloudflareApiError(
      'malformed',
      `${operation} returned a body that is not JSON. The result is unknown; try again.`,
      { status },
    );
  if (body.success !== true)
    throw new CloudflareApiError('upstream', `${operation} was not accepted: ${errorText(body)}.`, {
      status,
    });
  return {
    result: body.result as T,
    ...(body.result_info !== undefined && { resultInfo: body.result_info }),
  };
}
