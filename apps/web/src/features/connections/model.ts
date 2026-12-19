import type {
  AccountSummary,
  AdapterSurface,
  ControlSettings,
  CredentialField,
  CredentialVerificationHistory,
  InventoryQuery,
  ProviderName,
} from '@ostia/contracts';
import {
  fetchAdapterSurfaces,
  fetchCredentialVerifications,
  fetchSettings,
} from '@/lib/control-api';
import { connectionStatus, connectionStatuses } from '@/lib/connection-status';

export { connectionStatus, connectionStatuses };
import { providerDetailHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { isProviderDisabled } from '@/lib/provider-availability';

export type Connection = Required<InventoryQuery> & {
  provider: ProviderName;
  capability: CredentialField['capability'];
  fields: CredentialField[];
  configured: boolean;
  checkSupported: boolean;
  historyAvailable: boolean;
  history: CredentialVerificationHistory['history'];
  /** The adapter depths this connection registers. */
  act: boolean;
  provisionKinds: AdapterSurface['provisionKinds'];
};

export type ConnectionDirectory = Awaited<ReturnType<typeof loadConnections>>;

export function accountHref({ provider, account }: Pick<Connection, 'provider' | 'account'>) {
  return providerDetailHref(provider, { tab: 'accounts', account, manage: '1' });
}

export async function loadConnections(signal: AbortSignal) {
  const [settings, surfaces, verification] = await Promise.all([
    fetchSettings(signal),
    fetchAdapterSurfaces(signal),
    fetchCredentialVerifications(signal)
      .then((rows) => ({ rows }))
      .catch(() => ({ rows: [], unavailable: true as const })),
  ]);
  // A disabled Provider keeps stored Credentials, but it is not served: its
  // Accounts and connections stay out of the UI
  // (docs/architecture/module-boundaries.md).
  const served = <T extends { provider: string }>(rows: readonly T[]) =>
    rows.filter(({ provider }) => !isProviderDisabled(provider));
  const accounts = served(settings.credentials.accounts);
  return {
    accounts,
    ...(settings.credentials.cloudflare ? { cloudflare: settings.credentials.cloudflare } : {}),
    providers: [...new Set(accounts.map(({ provider }) => provider))].toSorted((a, b) =>
      providerLabel(a).localeCompare(providerLabel(b)),
    ),
    connections: served(
      connectionList(settings, surfaces, verification.rows, !('unavailable' in verification)),
    ),
    verificationUnavailable: 'unavailable' in verification,
  };
}

const connectionKey = ({ provider, account, capability }: Required<InventoryQuery>) =>
  JSON.stringify([provider, account, capability]);

function connectionList(
  settings: ControlSettings,
  surfaces: AdapterSurface[],
  history: CredentialVerificationHistory[],
  historyAvailable: boolean,
) {
  const checks = new Map(history.map((row) => [connectionKey(row), row.history]));
  const registered = new Set(surfaces.map(connectionKey));
  const entries = new Map(
    surfaces.map(
      ({ provider, account, capability, configured, inventory, act, provisionKinds }) => [
        connectionKey({ provider, account, capability }),
        {
          provider,
          account,
          capability,
          configured,
          checkSupported: inventory === 'remote',
          historyAvailable,
          fields: [] as CredentialField[],
          history: checks.get(connectionKey({ provider, account, capability })) ?? [],
          act,
          provisionKinds,
        },
      ],
    ),
  );
  for (const field of settings.credentials.fields) {
    const id = connectionKey(field);
    const entry = entries.get(id);
    if (entry) entry.fields.push(field);
    else
      entries.set(id, {
        provider: field.provider,
        account: field.account,
        capability: field.capability,
        configured: false,
        checkSupported: false,
        historyAvailable,
        fields: [field],
        history: checks.get(id) ?? [],
        act: false,
        provisionKinds: [],
      });
  }
  for (const [id, entry] of entries) {
    if (!registered.has(id)) {
      entry.configured =
        entry.fields.some(({ configured }) => configured) &&
        entry.fields.every((field) => field.required !== true || field.configured);
    }
  }
  return [...entries.values()];
}

export function sameAccount(
  scope: { provider?: string; account?: string },
  account: AccountSummary,
) {
  return scope.provider === account.provider && scope.account === account.account;
}

/** Worst first: the order an account's aggregate status and its service rows follow. */
const accountStatusOrder = [
  'rejected',
  'unavailable',
  'incomplete',
  'unverified',
  'historyUnavailable',
  'unsupported',
  'verified',
] as const satisfies readonly (keyof typeof connectionStatuses)[];

export type AccountGroup = {
  account: AccountSummary;
  connections: Connection[];
  total: number;
  configured: number;
  needsSetup: number;
  hasCredentials: boolean;
  status: keyof typeof connectionStatuses;
};

/** The label an Account shows: its email, then its note, then its Account name. */
export function accountLabel({
  account,
  email,
  note,
}: Pick<AccountSummary, 'account' | 'email' | 'note'>) {
  return email ?? note ?? account;
}

/**
 * Accounts with their service connections: counts come from every connection,
 * the listed rows and aggregate status from the visible ones.
 */
export function accountGroups(
  accounts: readonly AccountSummary[],
  all: readonly Connection[],
  visible: readonly Connection[] = all,
): AccountGroup[] {
  return accounts.map((account) => {
    const own = all.filter((entry) => sameAccount(entry, account));
    const rows = visible.filter((entry) => sameAccount(entry, account));
    const shown = rows.length ? rows : own;
    const states = new Set(shown.map(connectionStatus));
    if (states.has('verified')) states.delete('unsupported');
    return {
      account,
      connections: [...rows].toSorted(byStatus),
      total: shown.length,
      configured: shown.filter((entry) => entry.configured).length,
      needsSetup: shown.filter((entry) => connectionStatus(entry) === 'incomplete').length,
      hasCredentials: own.some(
        (entry) => entry.configured || entry.fields.some(({ configured }) => configured),
      ),
      status: accountStatusOrder.find((state) => states.has(state)) ?? 'incomplete',
    };
  });
}

function byStatus(a: Connection, b: Connection) {
  const rank = (entry: Connection) => accountStatusOrder.indexOf(connectionStatus(entry));
  return rank(a) - rank(b) || a.capability.localeCompare(b.capability);
}
