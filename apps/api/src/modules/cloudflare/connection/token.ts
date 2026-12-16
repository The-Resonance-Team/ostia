import { isRecord } from '../../../record';
import { normalizeCloudflareAccountId } from './account';

/**
 * One stored Cloudflare User API token.
 *
 * `token` is secret: never log this object or return it from an HTTP handler.
 * `accounts` are Cloudflare Account IDs, lower-case. `permissions` counts the
 * permission groups the token policies grant per Account ID.
 */
export type CloudflareToken = {
  readonly id: string;
  readonly token: string;
  readonly accounts: readonly string[];
  readonly primaryAccountId?: string;
  readonly accountNames?: Readonly<Record<string, string>>;
  readonly permissions?: Readonly<Record<string, number>>;
  readonly discoveryFailed?: boolean;
};

/** One Control center Account label bound to a Cloudflare Account ID. */
export type CloudflareAccountLink = {
  readonly id: string;
  readonly account: string;
  readonly name?: string;
};

/** The stored Cloudflare connection: token summaries and their account links. */
export type CloudflareStoredConnection = {
  readonly tokens: readonly CloudflareToken[];
  readonly accounts: readonly CloudflareAccountLink[];
};

export const EMPTY_CLOUDFLARE_CONNECTION: CloudflareStoredConnection = {
  tokens: [],
  accounts: [],
};

/** The Credential field holding the shared Cloudflare connection document. */
export const cloudflareConnectionField = 'cloudflareSharedConnection';

/**
 * Parse the stored connection document.
 *
 * Accepts Hub's format (`{ tokens }` or a legacy single token object) and this
 * wave's `accounts` links. An entry that cannot be understood is an error, not
 * a silently dropped token: a lost token is lost access.
 */
export function parseCloudflareConnection(value: unknown): CloudflareStoredConnection {
  if (value === undefined || value === null || value === '') return EMPTY_CLOUDFLARE_CONNECTION;
  let parsed: unknown;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw new Error('Invalid shared Cloudflare connection');
  }
  // Older installations stored a single token in the same encrypted field.
  const entries =
    isRecord(parsed) && 'tokens' in parsed
      ? parsed.tokens
      : [isRecord(parsed) ? { ...parsed, id: 'legacy' } : parsed];
  if (!Array.isArray(entries)) throw new Error('Invalid shared Cloudflare connection');
  const tokens = entries.map(readToken);
  const accounts = readLinks(isRecord(parsed) ? parsed.accounts : undefined);
  return { tokens, accounts };
}

function readToken(entry: unknown): CloudflareToken {
  if (
    !isRecord(entry) ||
    typeof entry.id !== 'string' ||
    entry.id === '' ||
    typeof entry.token !== 'string' ||
    entry.token === '' ||
    !Array.isArray(entry.accounts) ||
    !entry.accounts.every((id) => normalizeCloudflareAccountId(id) !== undefined)
  )
    throw new Error('Invalid shared Cloudflare connection');
  const accounts = [
    ...new Set(entry.accounts.map((id: string) => normalizeCloudflareAccountId(id)!)),
  ];
  const permissions = isRecord(entry.permissions)
    ? (Object.fromEntries(
        Object.entries(entry.permissions).filter(
          ([id, count]) =>
            normalizeCloudflareAccountId(id) !== undefined &&
            Number.isSafeInteger(count) &&
            Number(count) >= 0,
        ),
      ) as Record<string, number>)
    : undefined;
  const accountNames = isRecord(entry.accountNames)
    ? (Object.fromEntries(
        Object.entries(entry.accountNames).filter(
          ([id, name]) => accounts.includes(id.toLowerCase()) && typeof name === 'string',
        ),
      ) as Record<string, string>)
    : undefined;
  const primaryAccountId = normalizeCloudflareAccountId(entry.primaryAccountId);
  return {
    id: entry.id,
    token: entry.token,
    accounts,
    primaryAccountId:
      primaryAccountId !== undefined && accounts.includes(primaryAccountId)
        ? primaryAccountId
        : accounts.length === 1
          ? accounts[0]
          : undefined,
    accountNames,
    permissions,
    discoveryFailed: entry.discoveryFailed === true || undefined,
  };
}

function readLinks(value: unknown): CloudflareAccountLink[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const links: CloudflareAccountLink[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const id = normalizeCloudflareAccountId(entry.id);
    if (id === undefined || seen.has(id) || typeof entry.account !== 'string') continue;
    seen.add(id);
    links.push({
      id,
      account: entry.account,
      ...(typeof entry.name === 'string' && { name: entry.name }),
    });
  }
  return links;
}

/** Serialize the connection for storage; token values stay inside the document. */
export function serializeCloudflareConnection(connection: CloudflareStoredConnection): string {
  return JSON.stringify({
    tokens: connection.tokens,
    ...(connection.accounts.length > 0 && { accounts: connection.accounts }),
  });
}

/** Every Cloudflare Account ID any token can see, first-seen order. */
export function cloudflareAccountIds(tokens: readonly CloudflareToken[]): string[] {
  return [...new Set(tokens.flatMap(({ accounts }) => accounts))];
}

/** The display name Cloudflare reported for an Account ID, from any token. */
export function cloudflareAccountNames(
  tokens: readonly CloudflareToken[],
): Map<string, string | undefined> {
  return new Map(tokens.flatMap(({ accountNames }) => Object.entries(accountNames ?? {})));
}
