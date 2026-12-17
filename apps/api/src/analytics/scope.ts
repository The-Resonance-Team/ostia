import { CAPABILITIES, PROVIDER_NAMES, type Capability, type ProviderName } from '@ostia/contracts';

/**
 * The dashboard's view of a quota scope.
 *
 * The read model's ledger identity is Workspace + scope + metric + window.
 * A Provider writes its scope as `provider:capability:account`, which is the
 * one convention the dashboard can group by Provider, Capability and Account
 * without guessing. A scope that does not follow it is not shown as a
 * Provider row; the export still carries it verbatim.
 */
export type ScopeIdentity = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  readonly account: string;
};

/** The Account label used when a Provider has one unnamed connection. */
export const DEFAULT_ACCOUNT = 'default';

const ACCOUNT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

export function isAccountLabel(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_PATTERN.test(value) && value !== '__meta';
}

/** The canonical scope string a Provider collector writes. */
export function formatScope(identity: ScopeIdentity): string {
  return `${identity.provider}:${identity.capability}:${identity.account}`;
}

/** Parses a scope, or undefined when it is not a Provider scope. */
export function parseScope(scope: string): ScopeIdentity | undefined {
  const [provider, capability, account, ...rest] = scope.split(':');
  if (rest.length > 0 || provider === undefined || capability === undefined) return undefined;
  if (!(PROVIDER_NAMES as readonly string[]).includes(provider)) return undefined;
  if (!(CAPABILITIES as readonly string[]).includes(capability)) return undefined;
  const label = account === undefined || account === '' ? DEFAULT_ACCOUNT : account;
  if (!isAccountLabel(label)) return undefined;
  return {
    provider: provider as ProviderName,
    capability: capability as Capability,
    account: label,
  };
}
