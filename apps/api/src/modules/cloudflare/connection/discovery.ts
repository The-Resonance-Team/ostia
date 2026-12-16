import { randomUUID } from 'node:crypto';
import { isRecord } from '../../../record';
import {
  cloudflareAccountIdPattern,
  normalizeCloudflareAccountId,
  type CloudflareAccount,
} from './account';
import {
  CloudflareApiError,
  cloudflareRequest,
  isCloudflarePermissionRejection,
  type CloudflareFetch,
} from './http';
import type { CloudflareToken } from './token';

/** The Cloudflare API base; every request builds on it. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export type CloudflareClientOptions = {
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: CloudflareFetch;
  readonly baseUrl?: string;
  /** Per-request timeout in milliseconds; a timeout is an ambiguous failure. */
  readonly timeoutMs?: number;
  readonly pageSize?: number;
};

function fetchOf(options: CloudflareClientOptions): CloudflareFetch {
  return options.fetch ?? ((input, init) => globalThis.fetch(input, init));
}

function baseOf(options: CloudflareClientOptions): string {
  return (options.baseUrl ?? CLOUDFLARE_API_BASE).replace(/\/+$/u, '');
}

/**
 * List every Cloudflare account a token can see, following pagination.
 *
 * A 401/403 is an explicit permission rejection; a rate limit, timeout,
 * malformed page or upstream fault stays ambiguous. A token that sees no
 * account is reported as such, never as a rejection.
 */
export async function discoverCloudflareAccounts(
  token: string,
  options: CloudflareClientOptions = {},
): Promise<CloudflareAccount[]> {
  const fetchImpl = fetchOf(options);
  const base = baseOf(options);
  const pageSize = options.pageSize ?? 50;
  const accounts = new Map<string, CloudflareAccount>();
  for (let page = 1; ; page += 1) {
    const url = new URL(`${base}/accounts`);
    url.searchParams.set('per_page', String(pageSize));
    url.searchParams.set('page', String(page));
    const { result, resultInfo } = await cloudflareRequest<unknown>({
      fetchImpl,
      url: url.toString(),
      token,
      operation: 'List Cloudflare accounts',
      timeoutMs: options.timeoutMs,
    });
    if (!Array.isArray(result))
      throw new CloudflareApiError(
        'malformed',
        'List Cloudflare accounts returned an unexpected body. The result is unknown; try again.',
      );
    const previousCount = accounts.size;
    for (const entry of result) {
      if (!isRecord(entry)) {
        throw new CloudflareApiError(
          'malformed',
          'List Cloudflare accounts returned an invalid account. The result is unknown; try again.',
        );
      }
      const id = normalizeCloudflareAccountId(entry.id);
      if (id === undefined || typeof entry.name !== 'string')
        throw new CloudflareApiError(
          'malformed',
          'List Cloudflare accounts returned an invalid account. The result is unknown; try again.',
        );
      accounts.set(id, { id, name: entry.name });
    }
    const perPage = resultInfo?.per_page || pageSize;
    const totalPages =
      resultInfo?.total_pages ??
      (resultInfo?.total_count === undefined
        ? undefined
        : Math.ceil(resultInfo.total_count / perPage));
    if (totalPages === undefined ? result.length < perPage : page >= totalPages) break;
    if (accounts.size === previousCount)
      throw new CloudflareApiError(
        'malformed',
        'List Cloudflare accounts repeated a page. The result is unknown; try again.',
      );
  }
  if (accounts.size === 0)
    throw new CloudflareApiError(
      'no-accounts',
      'Cloudflare returned no accounts for this token. Check that it can read Account Settings.',
    );
  return [...accounts.values()];
}

/** What inspecting one token's policies concluded. */
export type CloudflareTokenInspection =
  | {
      readonly state: 'inspected';
      readonly tokenId: string;
      readonly permissions: Readonly<Record<string, number>>;
    }
  | { readonly state: 'policy-unavailable'; readonly tokenId: string; readonly message: string }
  | { readonly state: 'rejected'; readonly message: string }
  | { readonly state: 'ambiguous'; readonly message: string };

/**
 * Read one token's identity and the permission groups its policies grant per
 * account.
 *
 * A rejected verify call is explicit; anything else is classified, never
 * guessed. Policy inspection is best effort exactly as in Hub: a usable token
 * may not be allowed to read its own policies.
 */
export async function inspectCloudflareToken(
  token: string,
  accounts: readonly string[],
  options: CloudflareClientOptions = {},
): Promise<CloudflareTokenInspection> {
  const fetchImpl = fetchOf(options);
  const base = baseOf(options);
  const timeoutMs = options.timeoutMs;
  let tokenId: string;
  try {
    const { result } = await cloudflareRequest<unknown>({
      fetchImpl,
      url: `${base}/user/tokens/verify`,
      token,
      operation: 'Verify Cloudflare token',
      timeoutMs,
    });
    tokenId = isRecord(result) && typeof result.id === 'string' ? result.id.toLowerCase() : '';
    if (!cloudflareAccountIdPattern.test(tokenId))
      return {
        state: 'ambiguous',
        message: 'Cloudflare did not return a token identity. The result is unknown; try again.',
      };
  } catch (error) {
    return isCloudflarePermissionRejection(error)
      ? {
          state: 'rejected',
          message: 'Cloudflare did not accept this token (401/403).',
        }
      : {
          state: 'ambiguous',
          message: `Cloudflare could not verify this token: ${error instanceof Error ? error.message : String(error)}`,
        };
  }
  try {
    const { result } = await cloudflareRequest<unknown>({
      fetchImpl,
      url: `${base}/user/tokens/${tokenId}`,
      token,
      operation: 'Read Cloudflare token policies',
      timeoutMs,
    });
    if (!isRecord(result) || !Array.isArray(result.policies))
      return {
        state: 'policy-unavailable',
        tokenId,
        message: 'Cloudflare did not return token policies; permission coverage is unknown.',
      };
    const policies: unknown[] = result.policies;
    const permissions = Object.fromEntries(
      accounts.map((accountId) => {
        const groups = new Set<string>();
        for (const policy of policies) {
          if (
            !isRecord(policy) ||
            policy.effect !== 'allow' ||
            !isRecord(policy.resources) ||
            !Array.isArray(policy.permission_groups)
          )
            continue;
          const accountScope = 'com.cloudflare.api.account';
          if (
            policy.resources[`${accountScope}.*`] !== '*' &&
            policy.resources[`${accountScope}.${accountId}`] !== '*'
          )
            continue;
          for (const group of policy.permission_groups) {
            if (isRecord(group) && typeof group.id === 'string') groups.add(group.id);
          }
        }
        return [accountId, groups.size] as const;
      }),
    );
    return { state: 'inspected', tokenId, permissions };
  } catch (error) {
    return {
      state: 'policy-unavailable',
      tokenId,
      message: `Cloudflare token policies could not be read: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** The outcome of syncing one token against Cloudflare. */
export type CloudflareTokenSync = {
  readonly credential: CloudflareToken;
  readonly discovered: readonly CloudflareAccount[];
  readonly inspection: CloudflareTokenInspection;
};

/**
 * Discover one token's accounts and permissions, preserving what is still
 * valid from its previous entry.
 *
 * The token's id and primary account survive a refresh; a primary the token
 * can no longer see is dropped rather than kept as a stale selection.
 */
export async function syncCloudflareToken(
  token: string,
  previous?: CloudflareToken,
  options: CloudflareClientOptions = {},
): Promise<CloudflareTokenSync> {
  const discovered = await discoverCloudflareAccounts(token, options);
  const accountIds = discovered.map(({ id }) => id);
  const inspection = await inspectCloudflareToken(token, accountIds, options);
  const previousPrimary = previous?.primaryAccountId;
  const primaryAccountId =
    previousPrimary !== undefined && accountIds.includes(previousPrimary)
      ? previousPrimary
      : accountIds.length === 1
        ? accountIds[0]
        : undefined;
  const permissions =
    inspection.state === 'inspected' ? inspection.permissions : previous?.permissions;
  return {
    discovered,
    inspection,
    credential: {
      id: previous?.id ?? randomUUID(),
      token,
      accounts: accountIds,
      ...(primaryAccountId !== undefined && { primaryAccountId }),
      accountNames: Object.fromEntries(discovered.map(({ id, name }) => [id, name])),
      ...(permissions !== undefined && { permissions }),
    },
  };
}
