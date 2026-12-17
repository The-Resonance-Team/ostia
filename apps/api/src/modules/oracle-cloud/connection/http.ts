import { ociRequest, type OciSignatureCredentials } from '../../../capabilities/oci-signature';
import { isRecord } from '../../../record';
import { OracleCloudApiError } from './errors';
import type { OracleCloudFailure } from '@ostia/contracts';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type OracleCloudFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type OracleCloudRequestInput = {
  readonly fetchImpl: OracleCloudFetch;
  readonly credentials: OciSignatureCredentials;
  readonly operation: string;
  readonly service: string;
  readonly url: URL;
  readonly method?: 'GET' | 'POST' | 'DELETE';
  readonly body?: string;
  readonly date?: Date;
  readonly timeoutMs?: number;
};

/** OCI's own error text from a failed answer, without echoing credentials. */
async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (isRecord(body) && typeof body.message === 'string') {
    const code = typeof body.code === 'string' ? body.code : undefined;
    return code === undefined ? body.message : `${code}: ${body.message}`;
  }
  return `HTTP ${response.status}`;
}

function failureKind(status: number) {
  if (status === 401) return 'unauthorized' as const;
  if (status === 403) return 'forbidden' as const;
  if (status === 429) return 'rate-limited' as const;
  return 'upstream' as const;
}

/**
 * One signed OCI request.
 *
 * Every failure is classified: 401/403 are explicit permission rejections; a
 * rate limit, timeout, unparseable body, upstream fault or network failure is
 * ambiguous. The caller decides what to report; this function never treats
 * an unclear answer as a permission problem.
 */
export async function oracleCloudRequest({
  fetchImpl,
  credentials,
  operation,
  service,
  url,
  method = 'GET',
  body,
  date,
  timeoutMs = 15_000,
}: OracleCloudRequestInput): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Oracle Cloud did not answer in time', 'TimeoutError'));
  }, timeoutMs);
  try {
    const response = await ociRequest(
      (target, init) =>
        fetchImpl(target, { ...init, signal: controller.signal, redirect: 'error' }),
      {
        method,
        url,
        credentials,
        ...(body === undefined ? {} : { body }),
        ...(date === undefined ? {} : { date }),
      },
    );
    if (!response.ok) {
      const kind = failureKind(response.status);
      const detail = await errorText(response);
      throw new OracleCloudApiError(kind, `${operation} failed: ${detail}`, {
        status: response.status,
        service,
      });
    }
    return response;
  } catch (error) {
    if (error instanceof OracleCloudApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new OracleCloudApiError('timeout', `${operation} timed out`, {
        service,
        cause: error,
      });
    throw new OracleCloudApiError('network', `${operation} could not reach Oracle Cloud`, {
      service,
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** One OCI request whose JSON body must be readable. */
export async function oracleCloudJson<T>(
  input: OracleCloudRequestInput,
): Promise<{ value: T; response: Response }> {
  const response = await oracleCloudRequest(input);
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new OracleCloudApiError('malformed', `${input.operation} returned an unreadable answer`, {
      service: input.service,
    });
  }
  return { value: value as T, response };
}

/** One OCI list answer: a bare array or an `{ items }` collection. */
export function listItems<T>(value: unknown): readonly T[] {
  if (Array.isArray(value)) return value as readonly T[];
  if (isRecord(value) && Array.isArray(value.items)) return value.items as readonly T[];
  return [];
}

export type OracleListInput = Omit<OracleCloudRequestInput, 'url' | 'method' | 'body'> & {
  readonly url: string;
  /** Query parameters, in the caller's documented order. */
  readonly query?: Readonly<Record<string, string | undefined>>;
  /** The page-size parameter and value, when the collection accepts one. */
  readonly limit?: { readonly param: string; readonly value: number };
};

/**
 * Every page of one OCI list endpoint, following `opc-next-page`.
 *
 * A repeated page token ends the loop instead of looping forever, and the
 * page cap turns a runaway upstream into a failure rather than a hang.
 */
export async function listOraclePages<T>({
  url,
  query = {},
  limit,
  ...input
}: OracleListInput): Promise<{ readonly items: readonly T[]; readonly pages: number }> {
  const items: T[] = [];
  const seen = new Set<string>();
  let next: string | undefined;
  let pages = 0;
  do {
    const target = new URL(url);
    for (const [name, value] of Object.entries(query))
      if (value !== undefined) target.searchParams.set(name, value);
    if (limit !== undefined) target.searchParams.set(limit.param, String(limit.value));
    if (next !== undefined) target.searchParams.set('page', next);
    const { value, response } = await oracleCloudJson<unknown>({ ...input, url: target });
    items.push(...listItems<T>(value));
    pages += 1;
    const token = response.headers.get('opc-next-page') ?? undefined;
    if (token !== undefined && seen.has(token)) break;
    if (token !== undefined) seen.add(token);
    next = token;
    if (pages >= 100) {
      if (next !== undefined)
        throw new OracleCloudApiError(
          'upstream',
          `${input.operation} did not finish paging after 100 pages`,
          { service: input.service },
        );
      break;
    }
  } while (next !== undefined);
  return { items, pages };
}

/** One named read that can fail without sinking the others. */
export type OracleRead<T> = {
  readonly service: string;
  readonly label: string;
  readonly read: () => Promise<readonly T[]>;
};

/** What a set of independent reads found: the merged items and the failures. */
export type OraclePartialRead<T> = {
  readonly items: readonly T[];
  readonly warnings: readonly string[];
  readonly failures: readonly OracleCloudFailure[];
};

/**
 * Run independent OCI reads, keeping every successful result.
 *
 * A failed read becomes a warning and a classified failure; it never erases
 * the resources another read returned, and an ambiguous failure is never
 * relabelled as a permission rejection.
 */
export async function settleOracleReads<T>(
  reads: readonly OracleRead<T>[],
): Promise<OraclePartialRead<T>> {
  const settled = await Promise.allSettled(reads.map(({ read }) => read()));
  const items: T[] = [];
  const warnings: string[] = [];
  const failures: OracleCloudFailure[] = [];
  for (const [index, outcome] of settled.entries()) {
    const read = reads[index]!;
    if (outcome.status === 'fulfilled') {
      items.push(...outcome.value);
      continue;
    }
    const error = outcome.reason;
    const failure: OracleCloudFailure =
      error instanceof OracleCloudApiError
        ? {
            service: error.service,
            kind: error.kind,
            ...(error.status === undefined ? {} : { status: error.status }),
            message: error.message,
          }
        : {
            service: read.service,
            kind: 'upstream',
            message: error instanceof Error ? error.message : String(error),
          };
    failures.push(failure);
    warnings.push(`Could not read OCI ${read.label}. ${failure.message}`);
  }
  return { items, warnings, failures };
}
