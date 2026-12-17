import type { ComponentType } from 'react';
import type { ProviderName } from '@ostia/contracts';
import type { ConnectionDirectory } from '@/features/connections/model';
import { OracleCloudConnect } from './oracle-cloud/connect';
import { OracleCloudDefaults } from './oracle-cloud/defaults';

/**
 * The web composition root for Provider-owned screens.
 *
 * The shared Provider workspace renders generic screens. When a Provider needs
 * its own form or panel, it registers it here - the same way
 * apps/api/src/providers/registered-providers.ts composes the API modules.
 * Shared code never compares a Provider name; it looks the screen up.
 */
export type ProviderConnectFormProps = {
  directory: ConnectionDirectory;
  provider: ProviderName;
  initialCapability?: string;
  reload: () => void;
};

export type ProviderAccountPanelProps = {
  directory: ConnectionDirectory;
  account: string;
  onChanged: () => void;
};

const connectForms: Partial<Record<ProviderName, ComponentType<ProviderConnectFormProps>>> = {
  'oracle-cloud': ({ reload }) => <OracleCloudConnect reload={reload} />,
};

const accountPanels: Partial<Record<ProviderName, ComponentType<ProviderAccountPanelProps>>> = {
  'oracle-cloud': ({ account, onChanged }) => (
    <OracleCloudDefaults account={account} onChanged={onChanged} />
  ),
};

const accountTitles: Partial<
  Record<ProviderName, (directory: ConnectionDirectory, account: string) => string | undefined>
> = {
  cloudflare: (directory, account) =>
    directory.cloudflare?.accounts?.find((entry) => entry.account === account)?.name,
};

/** The Provider's own connect form, when it has one. */
export function providerConnectForm(provider: ProviderName) {
  return connectForms[provider];
}

/** The Provider's own Account panel, when it has one. */
export function providerAccountPanel(provider: ProviderName) {
  return accountPanels[provider];
}

/** The Provider's own display name for an Account, when it discovered one. */
export function providerAccountTitle(
  provider: ProviderName,
  directory: ConnectionDirectory,
  account: string,
) {
  return accountTitles[provider]?.(directory, account);
}
