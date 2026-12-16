import type { StatusTone } from '@/components/status-pill';

/**
 * One connection's access state: the shared vocabulary for every page that
 * shows a Provider, Account and Service scope (Connections, Providers, the
 * credential editor, activity).
 */
export const connectionStatuses = {
  incomplete: { label: 'Needs setup', tone: 'warning' },
  unverified: { label: 'Not verified', tone: 'neutral' },
  verified: { label: 'Verified', tone: 'good' },
  unsupported: { label: 'Configuration only', tone: 'neutral' },
  rejected: { label: 'Access rejected', tone: 'danger' },
  unavailable: { label: 'Check unavailable', tone: 'warning' },
  historyUnavailable: { label: 'History unavailable', tone: 'neutral' },
} satisfies Record<string, { label: string; tone: StatusTone }>;

export type ConnectionStatus = keyof typeof connectionStatuses;

type CheckState = 'verified' | 'incomplete' | 'unsupported' | 'rejected' | 'unavailable';

/** The part of a connection a status needs; compatible with CredentialVerificationHistory. */
export type ConnectionState = {
  configured: boolean;
  checkSupported: boolean;
  historyAvailable: boolean;
  history: readonly { current: boolean; state: CheckState; message?: string }[];
  fields?: readonly { field: string; required?: boolean; configured: boolean }[];
};

/** Worst first: used to aggregate several connections into one badge. */
const severity: ConnectionStatus[] = [
  'rejected',
  'unavailable',
  'incomplete',
  'historyUnavailable',
  'unverified',
  'unsupported',
  'verified',
];

export function connectionStatus(connection: ConnectionState): ConnectionStatus {
  if (!connection.configured) return 'incomplete';
  if (!connection.checkSupported) return 'unsupported';
  if (!connection.historyAvailable) return 'historyUnavailable';
  const result = connection.history.find((entry) => entry.current);
  return result?.state ?? 'unverified';
}

export function isUnavailableReadState(state: CheckState) {
  return state === 'rejected' || state === 'unavailable' || state === 'incomplete';
}

export function hasUnavailableRead(connection: ConnectionState) {
  return (
    connection.checkSupported &&
    connection.historyAvailable &&
    connection.history.some(({ current, state }) => current && isUnavailableReadState(state))
  );
}

/** The worst status among rows, or undefined when there is no connection. */
export function worstConnectionStatus(
  rows: readonly ConnectionState[],
): ConnectionStatus | undefined {
  let worst: ConnectionStatus | undefined;
  for (const row of rows) {
    const status = connectionStatus(row);
    if (worst === undefined || severity.indexOf(status) < severity.indexOf(worst)) worst = status;
  }
  return worst;
}

/** Account and provider badges reflect configured connections. Coverage is counted separately. */
export function connectionGroupStatus(rows: readonly ConnectionState[]) {
  const configured = rows.filter((row) => row.configured);
  const status = worstConnectionStatus(configured.length ? configured : rows);
  if (
    status &&
    status !== 'verified' &&
    status !== 'unsupported' &&
    configured.some((row) => connectionStatus(row) === 'verified')
  ) {
    return { label: 'Partially verified', tone: 'warning' as const };
  }
  if (status === 'unsupported' && configured.some((row) => connectionStatus(row) === 'verified'))
    return connectionStatuses.verified;
  return status ? connectionStatuses[status] : undefined;
}

/** Why a connection is in its status: the current check message or a known cause. */
export function connectionReason(connection: ConnectionState): string {
  const status = connectionStatus(connection);
  const current = connection.history.find((entry) => entry.current);
  switch (status) {
    case 'incomplete': {
      const missing = connection.fields?.filter((field) => field.required && !field.configured);
      return missing?.length
        ? `Missing required fields: ${missing.map(({ field }) => field).join(', ')}`
        : 'Missing required credential fields';
    }
    case 'unsupported':
      return 'Access checks are not supported; configuration only';
    case 'historyUnavailable':
      return 'Access check history is unavailable';
    case 'unverified':
      return connection.history.length
        ? 'The credentials changed. Check access for the current credentials.'
        : 'No access check has been recorded for these credentials.';
    case 'verified':
      return current?.message ?? 'Access verified';
    default:
      return current?.message ?? connectionStatuses[status].label;
  }
}

/** Where a status sits in the worst-first order, for sorting. */
export function connectionStatusRank(status: ConnectionStatus): number {
  return severity.indexOf(status);
}

export type ConnectionStatusCount = {
  status: ConnectionStatus;
  label: string;
  tone: StatusTone;
  count: number;
};

/** Per-status counts, worst first: the breakdown behind statusSummary. */
export function connectionStatusCounts(rows: readonly ConnectionState[]): ConnectionStatusCount[] {
  const counts = new Map<ConnectionStatus, number>();
  for (const row of rows) {
    const status = connectionStatus(row);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts.entries()]
    .toSorted(([a], [b]) => severity.indexOf(a) - severity.indexOf(b))
    .map(([status, count]) => ({
      status,
      count,
      label: connectionStatuses[status].label,
      tone: connectionStatuses[status].tone,
    }));
}

/** A short "2 access rejected · 1 needs setup" line for a provider or service row. */
export function statusSummary(rows: readonly ConnectionState[]): string {
  if (!rows.length) return 'No registered account and service';
  return connectionStatusCounts(rows)
    .map(({ label, count }) => `${count} ${label.toLowerCase()}`)
    .join(' · ');
}
