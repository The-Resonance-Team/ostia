import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Host-only cookies: never a Domain attribute (ADR 0022). */
export const SESSION_COOKIE = 'ostia_session';
export const IDENTITY_COOKIE = 'ostia_identity';

export type CookieOptions = {
  readonly secure: boolean;
  /** Seconds; omitted means a browser-session cookie. */
  readonly maxAgeSeconds?: number;
};

/** A high-entropy opaque token with a recognizable prefix. */
export function newOpaqueToken(prefix: string): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** Tokens are stored hashed: a database read never yields a usable cookie. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison of two token hashes. */
export function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const equals = part.indexOf('=');
    if (equals === -1) continue;
    const name = part.slice(0, equals).trim();
    if (name === '' || Object.hasOwn(cookies, name)) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(equals + 1).trim());
    } catch {
      // A malformed cookie is ignored, never fatal to the request.
    }
  }
  return cookies;
}

/** One Set-Cookie value: host-only, HttpOnly, SameSite=Lax, Secure when configured. */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (options.secure) parts.push('Secure');
  if (options.maxAgeSeconds !== undefined) parts.push(`Max-Age=${options.maxAgeSeconds}`);
  return parts.join('; ');
}

/** Expires a cookie with the same attributes as when it was set. */
export function clearCookie(name: string, options: CookieOptions): string {
  return serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
}
