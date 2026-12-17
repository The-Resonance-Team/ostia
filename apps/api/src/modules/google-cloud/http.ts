import { sign } from 'node:crypto';
import { GoogleCloudApiError } from './errors';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type GoogleCloudFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The Google OAuth token endpoint (JWT bearer grant). */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/** The Cloud Asset Inventory API root. */
export const GOOGLE_ASSET_BASE = 'https://cloudasset.googleapis.com/v1';

/** The non-secret half of a service account key. */
export type GoogleServiceAccount = {
  readonly clientEmail: string;
  readonly privateKey: string;
};

/** Read the service account fields out of an already validated JSON key. */
export function googleServiceAccount(raw: string): GoogleServiceAccount {
  const parsed = JSON.parse(raw) as { client_email: string; private_key: string };
  return { clientEmail: parsed.client_email, privateKey: parsed.private_key };
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function errorText(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.error_description === 'string' && record.error_description !== '')
      return record.error_description.slice(0, 200);
    if (typeof record.error === 'string' && record.error !== '') return record.error;
    if (typeof record.error === 'object' && record.error !== null) {
      const nested = record.error as Record<string, unknown>;
      if (typeof nested.message === 'string' && nested.message !== '')
        return nested.message.slice(0, 200);
    }
  }
  return response.statusText || `HTTP ${response.status}`;
}

async function fetchWithTimeout(
  fetchImpl: GoogleCloudFetch,
  url: string,
  init: RequestInit,
  operation: string,
  timeoutMs: number,
  tokenRequest = false,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Google Cloud did not answer in time', 'TimeoutError'));
  }, timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const status = response.status;
      const detail = await errorText(response);
      const kind = tokenRequest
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
      throw new GoogleCloudApiError(
        kind,
        `${operation} failed with ${status}${response.statusText ? ` ${response.statusText}` : ''}: ${detail}`,
        { status },
      );
    }
    return response;
  } catch (error) {
    if (error instanceof GoogleCloudApiError) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || name === 'TimeoutError' || name === 'AbortError')
      throw new GoogleCloudApiError('timeout', `${operation} timed out`, { cause: error });
    throw new GoogleCloudApiError('network', `${operation} could not reach Google Cloud`, {
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exchange the service account JWT for an access token.
 *
 * An invalid private key is a rejection (the credential is wrong); a network
 * or server fault stays ambiguous.
 */
export async function googleAccessToken(
  serviceAccount: GoogleServiceAccount,
  fetchImpl: GoogleCloudFetch,
  timeoutMs = 8000,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url({
    iss: serviceAccount.clientEmail,
    aud: GOOGLE_TOKEN_URL,
    iat: now,
    exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
  })}`;
  let signature: string;
  try {
    signature = sign('RSA-SHA256', Buffer.from(payload), serviceAccount.privateKey).toString(
      'base64url',
    );
  } catch {
    throw new GoogleCloudApiError(
      'unauthorized',
      'The Google Cloud service account private key is invalid',
    );
  }
  const response = await fetchWithTimeout(
    fetchImpl,
    GOOGLE_TOKEN_URL,
    {
      method: 'POST',
      redirect: 'error',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${payload}.${signature}`,
      }),
    },
    'Google authorization',
    timeoutMs,
    true,
  );
  const body = (await response.json().catch(() => undefined)) as
    { access_token?: string } | undefined;
  if (body?.access_token === undefined || body.access_token === '')
    throw new GoogleCloudApiError('malformed', 'Google did not return an access token');
  return body.access_token;
}

/** One authorized asset request; an unreadable body is malformed, not empty. */
export async function googleAssetJson<T>({
  fetchImpl,
  token,
  url,
  operation,
  timeoutMs = 10_000,
}: {
  fetchImpl: GoogleCloudFetch;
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
    throw new GoogleCloudApiError('malformed', `${operation} returned an unreadable answer`);
  }
}
