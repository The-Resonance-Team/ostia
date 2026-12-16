import {
  cloudflareFetch,
  confirmCloudflareAccess,
  type CloudflareAuth,
} from '../../credentials/cloudflare-auth';
import { ProviderHttpError, type FetchLike } from '../http';

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

type CloudflareEnvelope<T> = {
  readonly success: boolean;
  readonly result: T;
  readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
};

/**
 * Call one Cloudflare API endpoint with a Bearer token and parse its envelope.
 *
 * A non-2xx status or `success: false` surfaces the status and the Provider's
 * own error messages - never a silent empty result. `method` defaults to GET
 * and `body` is sent as JSON when given.
 */
export async function cloudflareRequest<T>(
  fetchImpl: FetchLike,
  url: string,
  auth: CloudflareAuth,
  operation: string,
  init: {
    readonly method?: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
  } = {},
): Promise<{ readonly result: T }> {
  const { method = 'GET', body } = init;
  const response = await cloudflareFetch(fetchImpl, auth, operation, (apiToken) => [
    url,
    {
      method,
      headers: {
        authorization: `Bearer ${apiToken}`,
        ...init.headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  ]);
  const envelope = (await response.json().catch(() => undefined)) as
    | CloudflareEnvelope<T>
    | undefined;
  const errors = envelope?.errors
    ?.map(({ code, message }) => [code, message].filter((part) => part !== undefined).join(' '))
    .join('; ');
  if (!response.ok || envelope === undefined || !envelope.success) {
    throw new ProviderHttpError(
      `${operation} failed with ${response.status} ${response.statusText}: ${errors || 'no error message'}`,
      response.status,
    );
  }
  confirmCloudflareAccess(response);
  return { result: envelope.result };
}
