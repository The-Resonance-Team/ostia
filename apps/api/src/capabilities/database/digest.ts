import { createHash, randomBytes } from 'node:crypto';
import type { FetchLike } from '../http';

/** The parts of a `WWW-Authenticate: Digest` challenge this client answers. */
export type DigestChallenge = {
  readonly realm: string;
  readonly nonce: string;
  /** `auth` when the server offers it; the legacy (no qop) flow otherwise. */
  readonly qop?: string;
  readonly opaque?: string;
  readonly algorithm?: string;
};

/**
 * Parse a `WWW-Authenticate: Digest ...` header (RFC 7616).
 *
 * Returns undefined for another scheme or a header without realm and nonce -
 * the caller then surfaces the original 401 instead of inventing a challenge.
 */
export function parseDigestChallenge(header: string | null): DigestChallenge | undefined {
  if (header === null) return undefined;
  const match = /^Digest\s+(.*)$/is.exec(header.trim());
  if (match === null) return undefined;

  const params: Record<string, string> = {};
  const param = /([a-zA-Z0-9_-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^,\s]*)/g;
  let found: RegExpExecArray | null;
  while ((found = param.exec(match[1])) !== null) {
    const value = found[2];
    params[found[1].toLowerCase()] =
      value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1).replace(/\\(.)/gs, '$1')
        : value;
  }

  const { realm, nonce } = params;
  if (realm === undefined || nonce === undefined) return undefined;
  const qops = params.qop?.split(',').map((qop) => qop.trim());
  return {
    realm,
    nonce,
    qop: qops?.includes('auth') ? 'auth' : undefined,
    opaque: params.opaque,
    algorithm: params.algorithm,
  };
}

export type DigestAuthorizationInput = {
  readonly challenge: DigestChallenge;
  readonly method: string;
  /** The request-target: path plus query, exactly as sent. */
  readonly uri: string;
  readonly username: string;
  readonly password: string;
  /** Nonce count, 1 for the first use of a nonce. */
  readonly nc?: number;
  /** Client nonce; random when omitted. */
  readonly cnonce?: string;
};

/**
 * The `Authorization: Digest ...` header value (RFC 7616, MD5 / MD5-sess).
 *
 * Atlas treats the API key's public key as the username and the private key as
 * the password, with a server nonce; `node:crypto` computes the same MD5
 * hashes a digest server expects.
 */
export function digestAuthorization({
  challenge,
  method,
  uri,
  username,
  password,
  nc = 1,
  cnonce = randomBytes(8).toString('hex'),
}: DigestAuthorizationInput): string {
  const md5 = (value: string) => createHash('md5').update(value).digest('hex');
  const algorithm = (challenge.algorithm ?? 'MD5').toUpperCase();
  const ha1Base = md5(`${username}:${challenge.realm}:${password}`);
  const ha1 = algorithm === 'MD5-SESS' ? md5(`${ha1Base}:${challenge.nonce}:${cnonce}`) : ha1Base;
  const ha2 = md5(`${method.toUpperCase()}:${uri}`);
  const ncValue = nc.toString(16).padStart(8, '0');
  const response = challenge.qop
    ? md5(`${ha1}:${challenge.nonce}:${ncValue}:${cnonce}:${challenge.qop}:${ha2}`)
    : md5(`${ha1}:${challenge.nonce}:${ha2}`);

  const parts = [
    `username="${username}"`,
    `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    `algorithm=${algorithm}`,
  ];
  if (challenge.opaque !== undefined) parts.push(`opaque="${challenge.opaque}"`);
  if (challenge.qop !== undefined) {
    parts.push(`qop=${challenge.qop}`, `nc=${ncValue}`, `cnonce="${cnonce}"`);
  }
  return `Digest ${parts.join(', ')}`;
}

export type DigestGetOptions = {
  readonly username: string;
  readonly password: string;
  readonly headers?: Readonly<Record<string, string>>;
};

/**
 * GET a URL with HTTP Digest auth: the first request collects the challenge,
 * the second carries the computed Authorization header.
 *
 * A first answer that is not 401, or a 401 without a Digest challenge, is
 * returned as-is so the caller's error handling surfaces the Provider's own
 * status and message.
 */
export async function digestGet(
  fetchImpl: FetchLike,
  url: string,
  { username, password, headers = {} }: DigestGetOptions,
): Promise<Response> {
  const first = await fetchImpl(url, { headers });
  if (first.status !== 401) return first;

  const challenge = parseDigestChallenge(first.headers.get('www-authenticate'));
  if (challenge === undefined) return first;

  const target = new URL(url);
  const authorization = digestAuthorization({
    challenge,
    method: 'GET',
    uri: `${target.pathname}${target.search}`,
    username,
    password,
  });
  return fetchImpl(url, { headers: { ...headers, authorization } });
}
