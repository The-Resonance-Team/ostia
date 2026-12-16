/**
 * Workspace slugs are DNS labels: they become the tenant subdomain.
 *
 * A slug is normalized (lowercase ASCII, words joined by one hyphen) and then
 * validated as one DNS label. Reserved labels are the names the platform uses
 * on the apex or for its own services, so a Workspace can never shadow them.
 */
export const MAX_SLUG_LENGTH = 63;

/** Labels that may not become a Workspace subdomain. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'account',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'dashboard',
  'dev',
  'dns',
  'docs',
  'email',
  'files',
  'gateway',
  'help',
  'id',
  'imap',
  'internal',
  'localhost',
  'login',
  'mail',
  'mcp',
  'media',
  'mx',
  'ns1',
  'ns2',
  'oauth',
  'ostia',
  'pop',
  'proxy',
  'signin',
  'signup',
  'smtp',
  'sso',
  'staging',
  'static',
  'status',
  'support',
  'system',
  'test',
  'vault',
  'web',
  'worker',
  'www',
]);

export class InvalidSlugError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSlugError';
  }
}

export class ReservedSlugError extends Error {
  constructor(readonly slug: string) {
    super(`The Workspace name "${slug}" is reserved`);
    this.name = 'ReservedSlugError';
  }
}

export class SlugTakenError extends Error {
  constructor(readonly slug: string) {
    super(`The Workspace name "${slug}" is already taken`);
    this.name = 'SlugTakenError';
  }
}

/** Lowercase ASCII, one hyphen between words, no leading or trailing hyphen. */
export function normalizeSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/-{2,}/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * The slug a Workspace may be provisioned with, or a typed error.
 *
 * Validation happens before any insert; the unique index is the final guard
 * against a concurrent claim.
 */
export function provisionableSlug(input: string): string {
  const slug = normalizeSlug(input);
  if (slug === '') throw new InvalidSlugError('A Workspace needs a name');
  if (slug.length > MAX_SLUG_LENGTH) {
    throw new InvalidSlugError(`A Workspace name is at most ${MAX_SLUG_LENGTH} characters`);
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(slug)) {
    throw new InvalidSlugError('A Workspace name must be a DNS label');
  }
  if (slug.includes('--') || slug.startsWith('xn--')) {
    throw new InvalidSlugError('A Workspace name must not look like an internationalized domain');
  }
  if (RESERVED_SLUGS.has(slug)) throw new ReservedSlugError(slug);
  return slug;
}

/** A slug derived from an email address, falling back to the local part. */
export function slugFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  return normalizeSlug(local);
}
