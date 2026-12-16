import type { CredentialAdapter } from '../../src/credentials/credentials';

/**
 * A Credential adapter over a table of Account → field values, so a contract
 * test can prove each Account is served its own Credentials.
 */
export function tableCredentials(
  table: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Pick<CredentialAdapter, 'get' | 'isConfigured' | 'accounts'> {
  return {
    get: (_feature, account = 'default') => table[account] ?? {},
    isConfigured: (_feature, account = 'default') => table[account] !== undefined,
    accounts: () => Object.keys(table),
  };
}
