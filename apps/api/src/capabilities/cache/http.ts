import { errorMessage, ProviderHttpError, type FetchLike } from '../http';

/** The HTTP Basic header for Upstash: email as user, API key as password. */
export function basicAuth(email: string, apiKey: string): string {
  return `Basic ${Buffer.from(`${email}:${apiKey}`).toString('base64')}`;
}

/**
 * One Cloudflare KV value answer.
 *
 * A read returns the stored value as the raw body (no JSON envelope); a write
 * or delete returns the usual JSON envelope with `success` and `result`.
 */
export type KvValueAnswer = {
  /** The stored value, for a read; absent for a write or delete. */
  readonly value?: string;
  /** The envelope's `success`, for a write or delete; absent for a read. */
  readonly success?: boolean;
  /** The Provider's error messages, when the envelope carries them. */
  readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
};

/** The JSON envelope a KV write or delete answers with (never a read). */
type KvValueEnvelope = {
  readonly success?: boolean;
  readonly result?: unknown;
  readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
};

/**
 * Read one KV value answer, surfacing the status and the Provider's own error
 * messages on failure - never a silent empty result.
 *
 * A successful read (`action: 'get'`) returns the raw stored value: even a
 * stored JSON object that looks like an envelope is a value, not an envelope.
 * A write or delete parses the envelope, and a failed read still reads it for
 * the Provider's error messages.
 */
export async function kvValueAnswer(
  response: Response,
  operation: string,
  action: 'get' | 'put' | 'delete',
): Promise<KvValueAnswer> {
  const text = await response.text();
  const envelope = action === 'get' && response.ok ? undefined : parseEnvelope(text);
  const errors = envelope?.errors
    ?.map(({ code, message }) => [code, message].filter((part) => part !== undefined).join(' '))
    .join('; ');
  if (!response.ok || envelope?.success === false) {
    throw new ProviderHttpError(
      `${operation} failed with ${response.status} ${response.statusText}: ${errors || 'no error message'}`,
      response.status,
    );
  }
  if (envelope === undefined) return { value: text };
  return {
    success: envelope.success ?? true,
    ...(typeof envelope.result === 'string' ? { value: envelope.result } : {}),
    ...(envelope.errors === undefined ? {} : { errors: envelope.errors }),
  };
}

/**
 * The envelope of a KV answer, or undefined when the body is not one.
 *
 * Only a JSON object carrying `success`, `errors` or `result` is an envelope:
 * a body starting with `{` that is not JSON is not one either, so it never
 * throws a raw parse error.
 */
function parseEnvelope(text: string): KvValueEnvelope | undefined {
  if (!text.trimStart().startsWith('{')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (!('success' in record) && !('errors' in record) && !('result' in record)) {
    return undefined;
  }
  return record as KvValueEnvelope;
}

/** One Upstash Redis REST answer: the command's result, or the command's error. */
export type RedisRestAnswer<T> = {
  readonly result?: T;
  readonly error?: string;
};

/** An Upstash REST endpoint host: `<name>.upstash.io`, no scheme or path. */
const UPSTASH_ENDPOINT = /^[a-z0-9-]+\.upstash\.io$/u;

/**
 * Run one Redis command over the Upstash REST API with a Bearer token.
 *
 * `endpoint` is the database's REST host (`https://` is stripped); it is
 * validated against `<name>.upstash.io` so the token is never sent to another
 * host. `path` holds the command and its URL-encoded arguments
 * (`set/key/value`); `body` is sent as the raw value for a `POST`. An HTTP
 * error, or a 200 with an `error` field, is surfaced with the Provider's own
 * message.
 * https://upstash.com/docs/redis/features/restapi
 */
export async function redisCommand<T>(
  fetchImpl: FetchLike,
  endpoint: string,
  token: string,
  command: string,
  path: string,
  body?: string,
): Promise<RedisRestAnswer<T>> {
  const host = endpoint.replace(/^https?:\/\//u, '').replace(/\/+$/u, '');
  if (!UPSTASH_ENDPOINT.test(host)) {
    throw new Error(
      `Upstash Redis ${command} needs an Upstash endpoint like "us1-merry-cat-32748.upstash.io", not "${endpoint}"`,
    );
  }
  const response = await fetchImpl(`https://${host}/${path}`, {
    method: command.toLowerCase() === 'get' ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }),
    },
    ...(body === undefined ? {} : { body }),
  });
  const answer = (await response.json().catch(() => undefined)) as RedisRestAnswer<T> | undefined;
  if (!response.ok) {
    throw new ProviderHttpError(
      `Upstash Redis ${command} failed with ${response.status} ${response.statusText}: ${answer?.error || errorMessage(answer)}`,
      response.status,
    );
  }
  if (answer?.error !== undefined) {
    throw new Error(`Upstash Redis ${command} failed: ${answer.error}`);
  }
  return answer ?? {};
}
