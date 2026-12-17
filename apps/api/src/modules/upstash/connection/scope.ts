import { UpstashConnectionError } from './errors';

/** A database REST host: `<name>.upstash.io`, no scheme or path. */
export const UPSTASH_ENDPOINT_PATTERN = /^[a-z0-9-]+\.upstash\.io$/u;

/** A commercial Upstash region id, e.g. `us-east-1`. */
const REGION_PATTERN = /^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/u;

/** A database id as the Developer API returns it. */
const DATABASE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

/** The account email is the Basic-auth user, not a secret. */
export function readUpstashEmail(value: unknown): string {
  if (typeof value !== 'string' || value.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(value))
    throw new UpstashConnectionError('Enter the Upstash account email.');
  return value;
}

/** The Developer API key; never echoed by a summary. */
export function readUpstashApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8 || value.length > 512)
    throw new UpstashConnectionError('Enter the Upstash Developer API key.');
  return value;
}

/**
 * The Redis REST host, normalized from a bare host or an https URL.
 *
 * The token is only ever sent to an Upstash host, so anything else is refused
 * here, before a request is built.
 */
export function readUpstashEndpoint(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new UpstashConnectionError(
      'Enter the database REST URL, e.g. "https://us1-merry-cat-32748.upstash.io".',
    );
  const raw = value.trim();
  let host: string;
  try {
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '')
      throw new Error('not a plain https host');
    if (url.pathname !== '/' && url.pathname !== '') throw new Error('path');
    host = url.hostname.toLowerCase();
  } catch {
    throw new UpstashConnectionError(
      'Enter an Upstash database REST URL like "https://us1-merry-cat-32748.upstash.io".',
    );
  }
  if (!UPSTASH_ENDPOINT_PATTERN.test(host))
    throw new UpstashConnectionError(
      `Upstash Redis needs an Upstash endpoint like "us1-merry-cat-32748.upstash.io", not "${raw}".`,
    );
  return host;
}

/** The Redis REST token; never echoed by a summary. */
export function readUpstashDataToken(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8 || value.length > 512)
    throw new UpstashConnectionError('Enter the database REST token.');
  return value;
}

export type UpstashScope = { readonly databaseId?: string; readonly region?: string };

/** The database/region an Account's data-plane reads are narrowed to. */
export function readUpstashScope(value: unknown): UpstashScope {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object') throw new UpstashConnectionError('Invalid Upstash scope.');
  const record = value as Record<string, unknown>;
  const databaseId = record.databaseId;
  const region = record.region;
  if (
    databaseId !== undefined &&
    (typeof databaseId !== 'string' || !DATABASE_ID_PATTERN.test(databaseId))
  )
    throw new UpstashConnectionError('Invalid Upstash database id.');
  if (region !== undefined && (typeof region !== 'string' || !REGION_PATTERN.test(region)))
    throw new UpstashConnectionError('Invalid Upstash region.');
  return {
    ...(databaseId === undefined ? {} : { databaseId }),
    ...(region === undefined ? {} : { region }),
  };
}
