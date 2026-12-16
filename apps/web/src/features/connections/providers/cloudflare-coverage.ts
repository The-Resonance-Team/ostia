import type { CloudflareConnectionStatus } from '@ostia/contracts';
import {
  connectionStatuses,
  connectionStatus,
  worstConnectionStatus,
} from '@/lib/connection-status';
import type { Connection } from '../model';

export type CloudflareAccountDetails = {
  id: string;
  name?: string;
  primary: boolean;
  tokenCount: number;
};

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
