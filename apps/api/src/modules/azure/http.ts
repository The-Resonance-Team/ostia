import { AzureApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type AzureFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Azure Resource Manager root. */
export const AZURE_MANAGEMENT = 'https://management.azure.com';

/** The tenant's OAuth token endpoint (the v1 resource grant the baseline used). */
export function azureLoginUrl(tenantId: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/token`;
}

async function armErrorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const error = (body as Record<string, unknown>).error;
    if (typeof error === 'object' && error !== null) {
      const message = (error as Record<string, unknown>).message;
      if (typeof message === 'string' && message !== '') return message.slice(0, 200);
      const code = (error as Record<string, unknown>).code;
      if (typeof code === 'string' && code !== '') return code;
    }
  }
  return response.statusText || `HTTP ${response.status}`;
}

async function fetchWithTimeout(
  fetchImpl: AzureFetch,
  url: string,
  init: RequestInit,
  operation: string,
  timeoutMs: number,
  credentialRequest = false,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Azure did not answer in time', 'TimeoutError'));
  }, timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const status = response.status;
      // The OAuth error body is never surfaced to an operator.
      const detail = credentialRequest ? '' : `: ${await armErrorText(response)}`;
      const kind = credentialRequest
        ? status === 400 || status === 401 || status === 403
          ? 'unauthorized'
          : status === 429
            ? 'rate-limited'
            : 'upstream'
        : status === 401
          ? 'unauthorized'
          : status === 403
            ? 'forbidden'
            : status === 429
              ? 'rate-limited'
              : status >= 500
                ? 'upstream'
                : 'malformed';
      throw new AzureApiError(
        kind,
        `${operation} failed with ${status}${response.statusText ? ` ${response.statusText}` : ''}${detail}`,
        { status },
      );
    }
    return response;
  } catch (error) {
    if (error instanceof AzureApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new AzureApiError('timeout', `${operation} timed out`, { cause: error });
    throw new AzureApiError('network', `${operation} could not reach Azure`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exchange the service principal for an ARM access token.
 *
 * The tenant decides where the token comes from; a 400/401/403 means the
 * principal or tenant is wrong (a rejection), a 429 or 5xx stays ambiguous.
 * The OAuth error body is never part of the message.
 */
export async function azureAccessToken({
  fetchImpl,
  tenantId,
  clientId,
  clientSecret,
  timeoutMs = 8000,
}: {
  fetchImpl: AzureFetch;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  timeoutMs?: number;
}): Promise<string> {
  const response = await fetchWithTimeout(
    fetchImpl,
    azureLoginUrl(tenantId),
    {
      method: 'POST',
      redirect: 'error',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        resource: AZURE_MANAGEMENT + '/',
      }),
    },
    'Azure service principal authentication',
    timeoutMs,
    true,
  );
  const body = (await response.json().catch(() => undefined)) as
    { access_token?: string } | undefined;
  if (body?.access_token === undefined || body.access_token === '')
    throw new AzureApiError('malformed', 'Azure did not return an access token');
  return body.access_token;
}

/** One authorized ARM request; an unreadable body is malformed, not empty. */
export async function azureResourceJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs = 10_000,
}: {
  fetchImpl: AzureFetch;
  token: string;
  url: string;
  operation: string;
  timeoutMs?: number;
}): Promise<T> {
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    { headers: { authorization: `Bearer ${token}` }, redirect: 'error' },
    operation,
    timeoutMs,
  );
  try {
    return (await response.json()) as T;
  } catch {
    throw new AzureApiError('malformed', `${operation} returned an unreadable answer`);
  }
}

/**
 * The next ARM page, only when it stays on the subscription resource list.
 * A continuation to another host, path or with embedded credentials is
 * refused instead of followed.
 */
export function readAzureNextLink(current: URL, nextLink: string): URL {
  const next = new URL(nextLink, current);
  if (
    next.origin !== AZURE_MANAGEMENT ||
    next.pathname.toLowerCase() !== current.pathname.toLowerCase() ||
    next.username ||
    next.password
  )
    throw new AzureApiError(
      'malformed',
      'Azure returned a continuation outside the subscription resource list',
    );
  return next;
}
