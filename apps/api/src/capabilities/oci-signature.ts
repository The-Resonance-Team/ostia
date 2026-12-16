import { createHash, createSign } from 'node:crypto';

/** The region host template of the OCI Core Services API. */
export const OCI_CORE_HOST = (region: string) => `https://iaas.${region}.oraclecloud.com`;

/** The API version segment of every Core Services path. */
export const OCI_CORE_API_VERSION = '20160918';

/**
 * The Credential fields an OCI request signature needs.
 *
 * `oracleOcid` is the tenancy, `oraclePrivateKey` the API key's RSA private
 * key in PEM form; `oracleUserOcid`, `oracleFingerprint` and `oracleRegion`
 * are read when present (region defaults to the home region).
 */
export type OciSignatureCredentials = {
  readonly oracleOcid: string;
  readonly oracleUserOcid?: string;
  readonly oracleFingerprint?: string;
  readonly oraclePrivateKey: string;
  readonly oracleRegion?: string;
};

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type OciFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type OciSignedRequest = {
  readonly method: string;
  readonly url: URL;
  readonly credentials: OciSignatureCredentials;
  /** The exact request body; when present its digest and length are signed too. */
  readonly body?: string;
  /** Injectable clock for tests; defaults to now. */
  readonly date?: Date;
};

/**
 * The OCI HTTP Signature headers for one request (Signature Version 1).
 *
 * OCI signs `(request-target) host date` for a GET, using RSA-SHA256 over the
 * signing string, and carries the result in `Authorization: Signature ...`.
 * This is the documented scheme, implemented with `node:crypto` only:
 * https://docs.oracle.com/en-us/iaas/Content/API/Concepts/signingrequests.htm
 */
export function ociSignature({
  method,
  url,
  credentials,
  body,
  date = new Date(),
}: OciSignedRequest): Record<string, string> {
  const headers: Record<string, string> = {
    '(request-target)': `${method.toLowerCase()} ${url.pathname}${url.search}`,
    host: url.host,
    date: date.toUTCString(),
  };
  if (body !== undefined) {
    // OCI requires the payload digest, type and length on a signed write.
    headers['x-content-sha256'] = createHash('sha256').update(body).digest('base64');
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(Buffer.byteLength(body));
  }
  const signedHeaders = Object.keys(headers);
  const signingString = signedHeaders.map((header) => `${header}: ${headers[header]}`).join('\n');
  const signature = createSign('RSA-SHA256')
    .update(signingString)
    .sign(credentials.oraclePrivateKey.replace(/\\n/gu, '\n'), 'base64');

  const keyId = [credentials.oracleOcid, credentials.oracleUserOcid, credentials.oracleFingerprint]
    .filter((part) => part !== undefined)
    .join('/');
  const authorization =
    `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",` +
    `headers="${signedHeaders.join(' ')}",signature="${signature}"`;

  // (request-target) is signed but never sent as a header.
  const wire = Object.fromEntries(
    Object.entries(headers).filter(([header]) => header !== '(request-target)'),
  );
  return { ...wire, authorization };
}

/**
 * One OCI request, signed with the API key.
 *
 * The signature covers the exact path and query sent, so callers build the URL
 * first (parameters in their documented order). A body is signed with its
 * SHA-256 digest and length, as OCI requires for writes.
 */
export async function ociRequest(
  fetchImpl: OciFetchLike,
  { method, url, credentials, body, date }: OciSignedRequest,
): Promise<Response> {
  const target = new URL(url);
  const headers = ociSignature({ method, url: target, credentials, body, date });
  return fetchImpl(target.toString(), {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  });
}

/**
 * GET one OCI URL, signed with the API key.
 *
 * The signature covers the exact path and query sent, so callers build the URL
 * first (parameters in their documented order).
 */
export async function ociGet(
  fetchImpl: OciFetchLike,
  url: string,
  credentials: OciSignatureCredentials,
  date?: Date,
): Promise<Response> {
  return ociRequest(fetchImpl, { method: 'GET', url: new URL(url), credentials, date });
}
