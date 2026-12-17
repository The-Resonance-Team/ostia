import { digestGet } from '../../capabilities/database/digest';
import { AtlasApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type AtlasFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Atlas Administration API root. */
export const ATLAS_API_BASE = 'https://cloud.mongodb.com/api/atlas/v2';

/** The clusters resource version the list request asks for. */
export const ATLAS_CLUSTERS_ACCEPT = 'application/vnd.atlas.2024-08-05+json';
/** The projects (groups) resource version the list request asks for. */
export const ATLAS_GROUPS_ACCEPT = 'application/vnd.atlas.2023-01-01+json';

export type AtlasRequest = {
  readonly fetchImpl: AtlasFetch;
  readonly publicKey: string;
  readonly privateKey: string;
  readonly url: string;
  readonly operation: string;
  readonly accept: string;
  readonly timeoutMs?: number;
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
    if (typeof record.reason === 'string' && record.reason !== '') return record.reason;
    if (typeof record.message === 'string' && record.message !== '') return record.message;
    if (typeof record.error === 'number') return `Atlas error ${record.error}`;
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * One Atlas Administration API GET, answering the Digest challenge.
 *
 * The public key is the Digest user and the private key its password; neither
 * is ever put in the URL. 401/403 are rejections; a rate limit, timeout,
 * unreadable body, upstream fault or network failure is ambiguous.
 */
export async function atlasJson<T>({
  fetchImpl,
  publicKey,
  privateKey,
  url,
  operation,
  accept,
  timeoutMs,
}: AtlasRequest): Promise<{ value: T; response: Response }> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Atlas did not answer in time', 'TimeoutError'));
  }, timeoutMs ?? 15_000);
  try {
    const response = await digestGet(
      (input, init) => fetchImpl(input, { ...init, signal: controller.signal }),
      url,
      { username: publicKey, password: privateKey, headers: { accept } },
    );
    if (!response.ok) {
      const detail = await errorText(response);
      throw new AtlasApiError(
        failureKind(response.status),
        `${operation} failed with ${response.status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status: response.status },
      );
    }
    try {
      return { value: (await response.json()) as T, response };
    } catch {
      throw new AtlasApiError('malformed', `${operation} returned an unreadable answer`);
    }
  } catch (error) {
    if (error instanceof AtlasApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new AtlasApiError('timeout', `${operation} timed out`, { cause: error });
    throw new AtlasApiError('network', `${operation} could not reach Atlas`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}
