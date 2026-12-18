import { Inject, Injectable } from '@nestjs/common';
import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';
import { CredentialStore } from './credential-store';
import {
  DEFAULT_ACCOUNT,
  type AccountName,
  type CredentialAdapter,
  type Credentials,
  type StoredCredentialAdapter,
} from './credentials';

/**
 * Every registered Credential adapter, keyed by Provider.
 *
 * Each adapter registers itself for one Provider in the constructor; a second
 * adapter for the same Provider is a boot error, not a silent override.
 */
@Injectable()
export class CredentialAdapters {
  private readonly adapters = new Map<ProviderName, CredentialAdapter>();

  constructor(
    private readonly store: CredentialStore,
    @Inject('STORED_CREDENTIAL_ADAPTERS')
    adapters: readonly StoredCredentialAdapter[],
  ) {
    for (const { provider, fields, optionalFields } of adapters) {
      this.register(provider, storedAdapter(store, provider, fields, optionalFields));
    }
  }

  register(provider: ProviderName, adapter: CredentialAdapter): void {
    if (this.adapters.has(provider)) {
      throw new Error(`A Credential adapter is already registered for "${provider}"`);
    }
    this.adapters.set(provider, adapter);
  }

  /** The adapter for one Provider, or undefined when no adapter is registered. */
  find(provider: ProviderName): CredentialAdapter | undefined {
    return this.adapters.get(provider);
  }

  /** The account names of one Provider: the implicit default first. */
  accounts(provider: ProviderName): readonly AccountName[] {
    return this.adapters.get(provider)?.accounts() ?? [DEFAULT_ACCOUNT];
  }

  accountIdentity(provider: ProviderName, account: AccountName): string {
    return this.store.accountIdentity(provider, account);
  }

  /** Typed Credential values for one Provider, Capability and Account. */
  get(provider: ProviderName, feature: Capability, account?: AccountName): Credentials {
    const adapter = this.adapters.get(provider);
    if (!adapter) throw new Error(`No Credential adapter is registered for "${provider}"`);
    return adapter.get(feature, account);
  }

  /** Whether one Provider Account has every Credential field of one Capability. */
  isConfigured(provider: ProviderName, feature: Capability, account?: AccountName): boolean {
    return this.adapters.get(provider)?.isConfigured(feature, account) ?? false;
  }

  /** Whether each Service has a configured Account. Different Services can use different Accounts. */
  isProviderConfigured(provider: ProviderName, features: readonly Capability[]): boolean {
    if (features.length === 0) return false;
    const accounts = this.accounts(provider);
    return features.every((feature) =>
      accounts.some((account) => this.isConfigured(provider, feature, account)),
    );
  }
}

type CredentialFields = Readonly<Partial<Record<Capability, readonly string[]>>>;

function storedAdapter(
  store: CredentialStore,
  provider: ProviderName,
  fields: CredentialFields,
  optionalFields: CredentialFields = {},
): CredentialAdapter {
  const features = Object.keys(fields) as Capability[];
  const required = (feature: Capability): readonly string[] => fields[feature] ?? [];
  const optional = (feature: Capability): readonly string[] => optionalFields[feature] ?? [];

  return {
    provider,
    features,
    accounts() {
      return store.accounts(provider);
    },
    get(feature, account) {
      // Optional fields are yielded when present; the adapter falls back to
      // its default otherwise.
      const credentials = store.get(
        provider,
        feature,
        [...required(feature), ...optional(feature)],
        account,
      );
      const missing = required(feature).filter((field) => !(field in credentials));
      if (missing.length > 0) {
        // Name the provider, feature and field - never a value.
        throw new Error(
          `${provider} is not configured for "${feature}": missing ${missing.join(', ')}`,
        );
      }
      return credentials;
    },
    isConfigured(feature, account) {
      const names = required(feature);
      const credentials = store.get(provider, feature, names, account);
      return names.length > 0 && names.every((field) => field in credentials);
    },
  };
}
