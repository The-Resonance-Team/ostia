import { Injectable } from '@nestjs/common';
import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';
import { CredentialStore } from './credential-store';
import type { AccountName, Credentials } from './credentials';
import { storedCredentialAdapters } from './stored-adapters.provider';

/**
 * The Credential port the Flow and MCP runtime reads.
 *
 * It is the narrow surface a caller needs - the account directory, stable
 * identities and typed values for one Capability - over the Credential store.
 * Callers depend on this port, not on the adapter registry that composes it,
 * so the store can move from the local file to hosted state without touching
 * a controller.
 */
@Injectable()
export class CredentialAccess {
  private readonly fields = new Map(
    storedCredentialAdapters.map(({ provider, fields, optionalFields }) => [
      provider,
      { fields, optionalFields: optionalFields ?? {} },
    ]),
  );

  constructor(private readonly store: CredentialStore) {}

  /** The account names stored for one Provider, the implicit default first. */
  accounts(provider: ProviderName): readonly AccountName[] {
    return this.store.accounts(provider);
  }

  /** The stable identity behind an account label. */
  accountIdentity(provider: ProviderName, account: AccountName): string {
    return this.store.accountIdentity(provider, account);
  }

  /** The Credential fields one Capability needs from a Provider. */
  fieldsFor(provider: ProviderName, capability: Capability): readonly string[] {
    return this.fields.get(provider)?.fields[capability] ?? [];
  }

  /** Typed values for one Provider, Capability and Account. */
  get(provider: ProviderName, capability: Capability, account?: AccountName): Credentials {
    const entry = this.fields.get(provider);
    const required = entry?.fields[capability] ?? [];
    const optional = entry?.optionalFields[capability] ?? [];
    return this.store.get(provider, capability, [...required, ...optional], account);
  }

  /** Whether every required field of one Capability and Account is present. */
  isConfigured(provider: ProviderName, capability: Capability, account?: AccountName): boolean {
    const required = this.fieldsFor(provider, capability);
    if (required.length === 0) return false;
    const values = this.get(provider, capability, account);
    return required.every((field) => field in values);
  }
}
