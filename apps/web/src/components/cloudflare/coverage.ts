import type { CloudflareConnectionStatus } from '@ostia/contracts';
import type { StatusTone } from '@/components/status-pill';
import {
  connectionStatus,
  connectionStatuses,
  worstConnectionStatus,
} from '@/lib/connection-status';
import type { Connection } from '@/features/connections/model';

/** One Cloudflare account as the connection status binds it to a Control label. */
export type CloudflareAccountDetails = {
  id: string;
  name?: string;
  primary: boolean;
  tokenCount: number;
};

/** Bind each Control Account label to its Cloudflare Account ID, primary flag and token count. */
export function cloudflareAccountDetails(status?: CloudflareConnectionStatus) {
  const primary = new Set(
    status?.tokens.flatMap(({ primaryAccountId }) => (primaryAccountId ? [primaryAccountId] : [])),
  );
  return new Map<string, CloudflareAccountDetails>(
    status?.accounts?.map(({ id, name, account }) => [
      account,
      {
        id,
        name,
        primary: primary.has(id),
        tokenCount: status.tokens.filter(({ accountIds }) => accountIds?.includes(id)).length,
      },
    ]),
  );
}

/**
 * The Cloudflare connection state shown as one badge.
 *
 * `partial` means some evidence is missing (a failed refresh or an unset
 * primary); `unauthorized` means no account was discovered at all - it is
 * never claimed for a rate limit or timeout.
 */
export function cloudflareConnectionState(status?: CloudflareConnectionStatus): {
  state: 'disconnected' | 'connected' | 'partial' | 'unauthorized';
  label: string;
  tone: StatusTone;
} {
  if (!status?.configured || status.tokens.length === 0)
    return { state: 'disconnected', label: 'Not connected', tone: 'neutral' };
  if (status.accountCount === 0)
    return { state: 'unauthorized', label: 'No accounts discovered', tone: 'danger' };
  if (status.tokens.some(({ discoveryFailed }) => discoveryFailed))
    return { state: 'partial', label: 'Refresh failed; last result kept', tone: 'warning' };
  if (
    status.tokens.some(
      ({ accountIds, primaryAccountId }) => (accountIds?.length ?? 0) > 1 && !primaryAccountId,
    )
  )
    return { state: 'partial', label: 'Primary account required', tone: 'warning' };
  return { state: 'connected', label: 'Connected', tone: 'good' };
}

/** Cloudflare accounts grouped the way the Accounts tab lists them. */
export function cloudflareAccountGroups(
  status: CloudflareConnectionStatus | undefined,
  accounts: readonly string[],
) {
  const details = cloudflareAccountDetails(status);
  return [
    {
      title: 'Primary accounts',
      accounts: accounts.filter((name) => details.get(name)?.primary),
    },
    {
      title: 'Linked accounts',
      accounts: accounts.filter((name) => details.get(name)?.primary === false),
    },
    {
      title: 'Manual accounts',
      accounts: accounts.filter((name) => !details.has(name)),
    },
  ];
}

/** Read-check coverage for the connections that support a check. */
export function cloudflareReadCoverage(connections: readonly Connection[]) {
  const rows = connections.filter(({ checkSupported }) => checkSupported);
  const verified = rows.filter((row) => connectionStatus(row) === 'verified').length;
  const worst = worstConnectionStatus(rows);
  const badge =
    verified && verified < rows.length
      ? { label: 'Partially verified', tone: 'warning' as const }
      : worst
        ? connectionStatuses[worst]
        : undefined;
  return { rows, verified, total: rows.length, worst, badge };
}

/** Coverage of the accounts selected as primary, with a missing-primary warning. */
export function cloudflarePrimaryCoverage(
  status: CloudflareConnectionStatus | undefined,
  connections: readonly Connection[],
) {
  if (!status?.tokens.length || !status.accounts) return;
  const details = cloudflareAccountDetails(status);
  const primary = [...details].filter(([, account]) => account.primary).map(([account]) => account);
  const coverage = cloudflareReadCoverage(
    connections.filter(({ account }) => details.get(account)?.primary),
  );
  const missingPrimary = status.tokens.some(
    ({ primaryAccountId, accountIds }) =>
      !primaryAccountId || !accountIds?.includes(primaryAccountId),
  );
  return {
    ...coverage,
    primaryCount: primary.length,
    badge: missingPrimary
      ? { label: 'Select primary account', tone: 'warning' as const }
      : (coverage.badge ?? connectionStatuses.unverified),
    summary: `${coverage.verified}/${coverage.total} primary account service checks verified`,
  };
}
