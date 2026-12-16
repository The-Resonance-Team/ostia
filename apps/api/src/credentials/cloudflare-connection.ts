import { BadGatewayException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { cloudflarePage, ProviderHttpError } from '../capabilities/http';
import { CLOUDFLARE_API_BASE } from '../capabilities/provision/http';
import { isRecord } from '../record';
import { DEFAULT_ACCOUNT, isAccountName } from './credentials';

export const cloudflareConnectionField = 'cloudflareSharedConnection';
export const cloudflareAccountField = 'cloudflareAccountId';
export const cloudflareIssuerField = 'cloudflareR2IssuerToken';
export const cloudflareTokenField = 'cloudflareApiToken';

export type CloudflareAccount = { id: string; name: string };
export const cloudflareAccountIdPattern = /^[a-f0-9]{32}$/iu;

export type CloudflareToken = {
  id: string;
  token: string;
  accounts: string[];
  primaryAccountId?: string;
  accountNames?: Record<string, string>;
  permissions?: Record<string, number>;
  discoveryFailed?: boolean;
};

export function cloudflareConnectionValue(document: unknown): string | undefined {
  const cloudflare = isRecord(document) ? document.cloudflare : undefined;
  const account = isRecord(cloudflare) ? cloudflare[DEFAULT_ACCOUNT] : undefined;
  const storage = isRecord(account) ? account.storage : undefined;
  const stored = isRecord(storage) ? storage[cloudflareConnectionField] : undefined;
  return typeof stored === 'string' ? stored : undefined;
}

export function readCloudflareTokens(document: unknown): CloudflareToken[] {
  const stored = cloudflareConnectionValue(document);
  if (stored === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    throw new Error('Invalid shared Cloudflare connection');
  }
  // Older installations stored a single token in the same encrypted field.
  const entries =
    isRecord(value) && 'tokens' in value
      ? value.tokens
      : [isRecord(value) ? { ...value, id: 'legacy' } : value];
  if (!Array.isArray(entries)) throw new Error('Invalid shared Cloudflare connection');
  return entries.map((entry): CloudflareToken => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      typeof entry.token !== 'string' ||
      !entry.token ||
      !Array.isArray(entry.accounts) ||
      !entry.accounts.every((id) => typeof id === 'string' && cloudflareAccountIdPattern.test(id))
    )
      throw new Error('Invalid shared Cloudflare connection');
    const permissions = isRecord(entry.permissions)
      ? (Object.fromEntries(
          Object.entries(entry.permissions).filter(
            ([id, count]) =>
              cloudflareAccountIdPattern.test(id) &&
              Number.isSafeInteger(count) &&
              Number(count) >= 0,
          ),
        ) as Record<string, number>)
      : undefined;
    const accounts = [...new Set(entry.accounts.map((id: string) => id.toLowerCase()))];
    const accountNames = isRecord(entry.accountNames)
      ? (Object.fromEntries(
          Object.entries(entry.accountNames).filter(
            ([id, name]) => accounts.includes(id) && typeof name === 'string',
          ),
        ) as Record<string, string>)
      : undefined;
    return {
      id: entry.id,
      token: entry.token,
      accounts,
      primaryAccountId:
        typeof entry.primaryAccountId === 'string' &&
        cloudflareAccountIdPattern.test(entry.primaryAccountId)
          ? entry.primaryAccountId.toLowerCase()
          : accounts.length === 1
            ? accounts[0]
            : undefined,
      accountNames,
      permissions,
      discoveryFailed: entry.discoveryFailed === true || undefined,
    };
  });
}

export async function syncCloudflareToken(token: string, previous?: CloudflareToken) {
  const discovered = await discoverCloudflareAccounts(token);
  const accounts = discovered.map(({ id }) => id);
  const permissions = await readTokenPermissions(token, accounts);
  return {
    discovered,
    credential: {
      id: previous?.id ?? randomUUID(),
      token,
      accounts,
      primaryAccountId:
        previous?.primaryAccountId ?? (accounts.length === 1 ? accounts[0] : undefined),
      accountNames: Object.fromEntries(discovered.map(({ id, name }) => [id, name])),
      permissions,
    } satisfies CloudflareToken,
  };
}

async function readTokenPermissions(token: string, accounts: readonly string[]) {
  const init = { redirect: 'error', signal: AbortSignal.timeout(4000) } as const;
  const base = `${CLOUDFLARE_API_BASE}/user/tokens`;
  try {
    const { result: identity } = await cloudflarePage<unknown>(
      fetch,
      `${base}/verify`,
      token,
      'Verify Cloudflare token',
      init,
    );
    if (
      !isRecord(identity) ||
      typeof identity.id !== 'string' ||
      !cloudflareAccountIdPattern.test(identity.id)
    )
      return;
    const { result } = await cloudflarePage<unknown>(
      fetch,
      `${base}/${identity.id}`,
      token,
      'Read Cloudflare token policies',
      init,
    );
    if (!isRecord(result) || !Array.isArray(result.policies)) return;
    const policies: unknown[] = result.policies;
    return Object.fromEntries(
      accounts.map((id) => {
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
            policy.resources[`${accountScope}.${id}`] !== '*'
          )
            continue;
          for (const group of policy.permission_groups) {
            if (isRecord(group) && typeof group.id === 'string') groups.add(group.id);
          }
        }
        return [id, groups.size];
      }),
    );
  } catch {
    // Policy inspection itself can require permission absent from a usable token.
    return undefined;
  }
}

export async function discoverCloudflareAccounts(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CloudflareAccount[]> {
  const accounts = new Map<string, CloudflareAccount>();
  const pageSize = 50;
  const signal = AbortSignal.timeout(15_000);
  try {
    for (let page = 1; ; page += 1) {
      const url = new URL(`${CLOUDFLARE_API_BASE}/accounts`);
      url.searchParams.set('per_page', String(pageSize));
      url.searchParams.set('page', String(page));
      const { result, resultInfo } = await cloudflarePage<CloudflareAccount[]>(
        fetchImpl,
        url.toString(),
        token,
        'List Cloudflare accounts',
        { redirect: 'error', signal },
      );
      const previousCount = accounts.size;
      for (const { id, name } of result) {
        if (
          typeof id !== 'string' ||
          !cloudflareAccountIdPattern.test(id) ||
          typeof name !== 'string'
        )
          throw new Error('Invalid Cloudflare account');
        accounts.set(id.toLowerCase(), { id: id.toLowerCase(), name });
      }
      const totalPages =
        resultInfo?.total_pages ??
        (resultInfo?.total_count === undefined
          ? undefined
          : Math.ceil(resultInfo.total_count / (resultInfo.per_page || pageSize)));
      if (
        totalPages === undefined
          ? result.length < (resultInfo?.per_page || pageSize)
          : page >= totalPages
      )
        break;
      if (accounts.size === previousCount) throw new Error('Cloudflare repeated an account page');
    }
  } catch (error) {
    if (error instanceof ProviderHttpError && [401, 403].includes(error.status))
      throw new ForbiddenException(
        'Cloudflare denied account discovery. Use a User API Token with Account Settings Read for the intended accounts.',
      );
    throw new BadGatewayException('Cloudflare could not list accounts. Try again.');
  }
  if (accounts.size === 0)
    throw new BadRequestException('Cloudflare returned no accounts for this token.');
  return [...accounts.values()];
}

export function matchCloudflareAccounts(
  discovered: readonly CloudflareAccount[],
  existing: readonly { account: string; cloudflareId?: string }[],
) {
  const used = new Set(existing.map(({ account }) => account));
  const knownIds = new Map<string, string>();
  for (const { account, cloudflareId } of existing) {
    if (!cloudflareId || knownIds.has(cloudflareId.toLowerCase())) continue;
    knownIds.set(cloudflareId.toLowerCase(), account);
  }
  return discovered.map(({ id, name }) => {
    const matched = knownIds.get(id);
    if (matched) return { account: matched, cloudflareId: id, created: false };

    const preferred = name.trim().slice(0, 64);
    const available = (label: string) =>
      isAccountName(label) && !used.has(label) && !Object.hasOwn(Object.prototype, label);
    let account = preferred;
    if (!available(account)) account = `Cloudflare ${id}`;
    const fallback = account;
    for (let suffix = 2; !available(account); suffix += 1) account = `${fallback} ${suffix}`;
    used.add(account);
    return { account, cloudflareId: id, created: true };
  });
}
