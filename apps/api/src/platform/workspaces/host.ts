/** Host header parsing: the first step of every request, before any tenant query. */

export class InvalidHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidHostError';
  }
}

const DNS_LABEL =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/**
 * The host name without port, trailing dot or case.
 *
 * Rejects anything a browser would not send as a single host: a list, an
 * authority with userinfo or path, an IP literal, an empty or overlong name.
 * Rejecting is deliberate - a host that cannot be parsed is never resolved
 * against the Workspace table.
 */
export function normalizeHost(raw: string | undefined | null): string {
  if (raw === undefined || raw === null || raw.trim() === '') {
    throw new InvalidHostError('Host header is missing');
  }
  let value = raw.trim().toLowerCase();
  if (value.includes(',') || value.includes('@') || value.includes('/') || value.includes('\\')) {
    throw new InvalidHostError('Host header must be one host name');
  }
  if (value.startsWith('[')) throw new InvalidHostError('IP literal hosts are not accepted');
  const colon = value.indexOf(':');
  if (colon !== -1) {
    const port = value.slice(colon + 1);
    if (!/^\d{1,5}$/u.test(port)) throw new InvalidHostError('Host header has an invalid port');
    value = value.slice(0, colon);
  }
  value = value.replace(/\.+$/u, '');
  if (!DNS_LABEL.test(value)) throw new InvalidHostError('Host header is not a DNS name');
  // An IP address is a valid Host but can never be one of our tenant names:
  // classifyHost marks it untrusted, so only host-agnostic routes answer it.
  return value;
}

/** What one host means for this deployment. */
export type HostScope =
  | { readonly kind: 'apex'; readonly host: string }
  | { readonly kind: 'tenant'; readonly host: string; readonly slug: string }
  | { readonly kind: 'untrusted'; readonly host: string };

/**
 * Classifies a host against the configured base domain.
 *
 * Only the apex and a single-label subdomain of it are ours; a nested name or
 * another domain is untrusted and must never reach tenant routing.
 */
export function classifyHost(host: string, baseDomain: string): HostScope {
  const base = baseDomain
    .trim()
    .toLowerCase()
    .replace(/^\.+|\.+$/gu, '');
  if (base === '') return { kind: 'untrusted', host };
  if (host === base) return { kind: 'apex', host };
  const suffix = '.' + base;
  if (host.endsWith(suffix)) {
    const label = host.slice(0, -suffix.length);
    if (label !== '' && !label.includes('.')) return { kind: 'tenant', host, slug: label };
  }
  return { kind: 'untrusted', host };
}
