/** Redirect targets: never let a callback parameter move the browser off our domain. */

export type ReturnTarget =
  { readonly kind: 'path'; readonly path: string } | { readonly kind: 'url'; readonly url: URL };

/** Control characters (including CR/LF) have no place in a redirect target. */
export function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export class UnsafeRedirectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRedirectError';
  }
}

/**
 * Parses a `returnTo` value into a same-deployment target.
 *
 * A relative path stays on the current host. An absolute URL must be http(s)
 * on the configured base domain or one of its subdomains, with no userinfo.
 * Everything else - another origin, a protocol-relative path, a backslash
 * trick, a non-http scheme or control characters - is rejected, so a caller
 * can never be turned into an open redirect.
 */
export function parseReturnTo(value: unknown, baseDomain: string): ReturnTarget | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new UnsafeRedirectError('returnTo must be a string');
  if (value.length > 2048) throw new UnsafeRedirectError('returnTo is too long');
  if (hasControlCharacters(value)) {
    throw new UnsafeRedirectError('returnTo contains control characters');
  }
  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.startsWith('/\\')) {
      throw new UnsafeRedirectError('returnTo must stay on this host');
    }
    return { kind: 'path', path: value };
  }
  if (value.includes('\\')) throw new UnsafeRedirectError('returnTo must not contain a backslash');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UnsafeRedirectError('returnTo must be a path or an absolute URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UnsafeRedirectError('returnTo must be an http(s) URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new UnsafeRedirectError('returnTo must not carry credentials');
  }
  const base = baseDomain
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/gu, '');
  const host = url.hostname.toLowerCase();
  if (base === '' || !(host === base || host.endsWith('.' + base))) {
    throw new UnsafeRedirectError('returnTo must stay on the configured domain');
  }
  return { kind: 'url', url };
}
