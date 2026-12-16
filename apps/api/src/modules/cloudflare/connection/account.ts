import { isAccountName } from '../../../credentials/credentials';

/**
 * A Cloudflare Account ID: 32 hexadecimal characters.
 *
 * It is the stable identity of a Cloudflare account across renames, and the
 * only key account overlap may use (ADR 0017).
 */
export const cloudflareAccountIdPattern = /^[a-f0-9]{32}$/iu;

/** One Cloudflare account as its API names it. */
export type CloudflareAccount = { readonly id: string; readonly name: string };

/** The canonical lower-case Account ID, or undefined when the value is not one. */
export function normalizeCloudflareAccountId(value: unknown): string | undefined {
  return typeof value === 'string' && cloudflareAccountIdPattern.test(value)
    ? value.toLowerCase()
    : undefined;
}

/** Whether a value is a Cloudflare Account ID. */
export function isCloudflareAccountId(value: unknown): value is string {
  return normalizeCloudflareAccountId(value) !== undefined;
}

/** One Control center Account label and the Cloudflare Account ID it is bound to. */
export type CloudflareAccountBinding = {
  readonly account: string;
  readonly cloudflareId?: string;
};

/** The result of matching one discovered Cloudflare account to a Control label. */
export type MatchedCloudflareAccount = {
  readonly account: string;
  readonly cloudflareId: string;
  readonly created: boolean;
};

/**
 * Match discovered Cloudflare accounts to Control center Account labels by
 * Cloudflare Account ID, never by display name.
 *
 * A known ID keeps its label. A new ID gets the Cloudflare name when it is a
 * usable, unused label; otherwise "Cloudflare <id>" with a numeric suffix.
 */
export function matchCloudflareAccounts(
  discovered: readonly CloudflareAccount[],
  existing: readonly CloudflareAccountBinding[],
): MatchedCloudflareAccount[] {
  const used = new Set(existing.map(({ account }) => account));
  const knownIds = new Map<string, string>();
  for (const { account, cloudflareId } of existing) {
    const id = normalizeCloudflareAccountId(cloudflareId);
    if (id === undefined || knownIds.has(id)) continue;
    knownIds.set(id, account);
  }
  // Several tokens can report the same Account ID with different names; the
  // binding is per ID, so the first report wins and no ID is bound twice.
  const unique = new Map<string, CloudflareAccount>();
  for (const account of discovered) {
    const id = account.id.toLowerCase();
    if (!unique.has(id)) unique.set(id, account);
  }
  return [...unique.values()].map(({ id, name }) => {
    const accountId = id.toLowerCase();
    const matched = knownIds.get(accountId);
    if (matched !== undefined) return { account: matched, cloudflareId: accountId, created: false };

    const preferred = name.trim().slice(0, 64);
    const available = (label: string) =>
      isAccountName(label) && !used.has(label) && !Object.hasOwn(Object.prototype, label);
    let account = available(preferred) ? preferred : `Cloudflare ${accountId}`;
    const fallback = account;
    for (let suffix = 2; !available(account); suffix += 1) account = `${fallback} ${suffix}`;
    used.add(account);
    return { account, cloudflareId: accountId, created: true };
  });
}

/**
 * Which tokens can see each Cloudflare Account ID.
 *
 * Overlap is per ID: two tokens that see the same account share one entry even
 * when Cloudflare reports different display names.
 */
export function cloudflareAccountOverlap(
  tokens: readonly { readonly id: string; readonly accounts: readonly string[] }[],
): Map<string, string[]> {
  const overlap = new Map<string, string[]>();
  for (const token of tokens) {
    for (const account of token.accounts) {
      const id = account.toLowerCase();
      overlap.set(id, [...(overlap.get(id) ?? []), token.id]);
    }
  }
  return overlap;
}
