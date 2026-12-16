import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';

/** The account every Provider has implicitly, and the one legacy documents migrate to. */
export const DEFAULT_ACCOUNT = 'default';
export const ACCOUNT_CREDENTIAL_SCOPE = '__shared';

/** A named credential set under one Provider (GLOSSARY: Account). */
export type AccountName = string;

/** Whether a value can name an Account without colliding with reserved object keys. */
export function isAccountName(value: unknown): value is AccountName {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value !== '__meta' &&
    value !== '__proto__' &&
    value.length <= 64
  );
}

/**
 * Credential values for one Provider, grouped by Capability.
 *
 * Every field is a secret: never log this object, never return it from an
 * HTTP handler, and pass it to `redact()` before it can reach a log or a
 * response.
 */
export type Credentials = Readonly<Record<string, string>>;

/** One Credential adapter serves exactly one Provider. */
export type CredentialAdapter = {
  readonly provider: ProviderName;
  /** The Credential fields this adapter can yield, one entry per Capability. */
  readonly features: readonly Capability[];
  /** The account names this adapter can serve: the implicit default first. */
  accounts(): readonly AccountName[];
  /** Typed Credential values for one Capability and Account; throws when unconfigured. */
  get(feature: Capability, account?: AccountName): Credentials;
  /** Whether every Credential field of one Capability and Account is present. */
  isConfigured(feature: Capability, account?: AccountName): boolean;
};

/**
 * A Credential adapter backed by a Credential store.
 *
 * `fields` maps each Capability to the Credential field names it needs; the
 * store resolves those names from the local Credentials file or the
 * environment. `optionalFields` are resolved too when present, but never
 * count against `isConfigured` (an adapter falls back to its default).
 */
export type StoredCredentialAdapter = {
  readonly provider: ProviderName;
  readonly fields: Readonly<Partial<Record<Capability, readonly string[]>>>;
  readonly optionalFields?: Readonly<Partial<Record<Capability, readonly string[]>>>;
};
