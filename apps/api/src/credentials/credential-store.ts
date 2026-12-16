import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { dataFile } from '../data-dir';
import { getHostedState, hostedAccounts, hostedCredentials, hostedIdentity } from '../hosted-state';
import { CAPABILITIES, type Capability } from '../providers/capability';
import {
  cloudflareAccountField,
  cloudflareIssuerField,
  cloudflareTokenField,
  readCloudflareTokens,
} from './cloudflare-connection';
import { attachCloudflareAuth, cloudflareCandidates } from './cloudflare-auth';
import { ACCOUNT_CREDENTIAL_SCOPE, DEFAULT_ACCOUNT, type Credentials } from './credentials';
import { accountCredentialFields } from './stored-adapters.provider';
import { isProviderName, type ProviderName } from '../providers/provider';
import { isRecord } from '../record';
import { decodeSecretDocument, masterKey } from './secret-document';

const DEFAULT_CREDENTIALS_FILE = '/etc/ostia/credentials.json';

/**
 * The Credentials file path.
 *
 * `CONTROL_CREDENTIALS_FILE` wins. Otherwise the system location
 * `/etc/ostia/credentials.json` is used when it (or `/etc` to create it) is
 * writable, as in a deployment running as a service user; a dev run falls back
 * to `credentials.json` in the data directory (`CONTROL_DATA_DIR`, default
 * `~/.local/share/control`) so it works without root.
 */
export function credentialsFilePath(
  env: Record<string, string | undefined> = process.env,
  isSystemFileWritable: () => boolean = canUseSystemFile,
): string {
  const configured = env.CONTROL_CREDENTIALS_FILE;
  if (configured !== undefined && configured !== '') return configured;
  return isSystemFileWritable() ? DEFAULT_CREDENTIALS_FILE : dataFile('credentials.json');
}

/**
 * Whether the system Credentials location can be created or written.
 *
 * The file's own directory wins when it is writable; otherwise a writable
 * parent (/etc) is enough, because the directory can be created. Any other
 * outcome is false.
 */
function canUseSystemFile(): boolean {
  const dir = dirname(DEFAULT_CREDENTIALS_FILE);
  return isWritable(dir) || isWritable(dirname(dir));
}

function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    // A missing directory is not writable by itself; its parent may be.
    return false;
  }
}

/**
 * The shape of a Credentials file.
 *
 * A top-level Provider key holds Account keys, each an object of Capability
 * keys (`{ cloudflare: { default: { notifications: { cloudflareApiToken: ... } } } }`).
 * For the default account a legacy document (Capability keys directly under
 * the Provider, or Credential fields applied to every Capability) still reads.
 */
export type CredentialsFile = Readonly<
  Record<string, Readonly<Record<string, string | Readonly<Record<string, string>>>>>
>;

/** Where one Credential field's value comes from. */
export type CredentialSource = 'file' | 'environment' | 'missing';

/**
 * One Credential field resolved from the Credentials file or the environment.
 *
 * The file wins: the named Account's Capability-scoped entry (for the default
 * account also a legacy Provider-wide or Capability-level one), then - for the
 * default account only - the environment variable named after the field
 * (`cloudflareApiToken` reads `CLOUDFLARE_API_TOKEN`).
 */
export function resolveCredentialField(
  file: CredentialsFile,
  provider: string,
  feature: Capability,
  field: string,
  account: string = DEFAULT_ACCOUNT,
  env: Record<string, string | undefined> = process.env,
  includeShared = true,
): { value?: string; source: CredentialSource; shared?: true; accountShared?: true } {
  const providerEntry: Record<string, unknown> = file[provider] ?? {};
  const accountEntry = asRecord(providerEntry[account]);
  const scopedEntry = asRecord(accountEntry[feature]);
  if (
    includeShared &&
    provider === 'cloudflare' &&
    (field === cloudflareTokenField ||
      field === cloudflareAccountField ||
      field === cloudflareIssuerField)
  ) {
    const id = asRecord(accountEntry.storage)[cloudflareAccountField];
    const scopedId = scopedEntry[cloudflareAccountField];
    if (
      typeof id === 'string' &&
      (scopedId === undefined ||
        (typeof scopedId === 'string' && scopedId.toLowerCase() === id.toLowerCase()))
    ) {
      if (field === cloudflareTokenField && feature === 'notifications')
        return resolveCredentialField(file, provider, feature, field, account, env, false);
      const shared = cloudflareCandidates(readCloudflareTokens(file), id.toLowerCase())[0];
      if (shared) {
        if (field === cloudflareIssuerField) {
          const explicit = resolveCredentialField(
            file,
            provider,
            feature,
            field,
            account,
            env,
            false,
          );
          if (explicit.value) return explicit;
        }
        return {
          value: field === cloudflareAccountField ? id : shared.value,
          source: 'file',
          shared: true,
        };
      }
    }
  }
  if (provider === 'oracle-cloud') {
    const defaults = asRecord(accountEntry[ACCOUNT_CREDENTIAL_SCOPE]);
    // New OCI connections store an explicit default compartment and can vary
    // the resource scope independently of the service signing key.
    if (typeof defaults.oracleCompartmentId === 'string') {
      if (field === 'oracleOcid') {
        const value = defaults[field];
        if (typeof value === 'string') return { value, source: 'file', accountShared: true };
      }
      const override = scopedEntry[field];
      if (typeof override === 'string' && override) return { value: override, source: 'file' };
      const hasSigningOverride = ['oracleUserOcid', 'oracleFingerprint', 'oraclePrivateKey'].some(
        (name) => typeof scopedEntry[name] === 'string',
      );
      const value = defaults[field];
      if (
        typeof value === 'string' &&
        (!hasSigningOverride || field === 'oracleRegion' || field === 'oracleCompartmentId')
      )
        return { value, source: 'file', accountShared: true };
      return { source: 'missing' };
    }
  }
  const fromAccount = scopedEntry[field] ?? accountEntry[field];
  if (typeof fromAccount === 'string' && fromAccount.length > 0) {
    return { value: fromAccount, source: 'file' };
  }
  // Older default-account files also support service-level and provider-wide values.
  const legacyEntry = account === DEFAULT_ACCOUNT ? asRecord(providerEntry[feature]) : {};
  if (account === DEFAULT_ACCOUNT) {
    const fromLegacy = legacyEntry[field] ?? providerEntry[field];
    if (typeof fromLegacy === 'string' && fromLegacy.length > 0)
      return { value: fromLegacy, source: 'file' };
  }
  const bundle = isProviderName(provider) ? accountCredentialFields[provider] : undefined;
  if (
    bundle?.includes(field) &&
    !bundle.some(
      (name) =>
        typeof (
          scopedEntry[name] ??
          accountEntry[name] ??
          legacyEntry[name] ??
          (account === DEFAULT_ACCOUNT ? providerEntry[name] : undefined)
        ) === 'string',
    )
  ) {
    const value = asRecord(accountEntry[ACCOUNT_CREDENTIAL_SCOPE])[field];
    if (typeof value === 'string' && value.length > 0)
      return { value, source: 'file', accountShared: true };
  }
  if (account === DEFAULT_ACCOUNT) {
    const envValue = env[fieldEnvName(field)];
    if (envValue !== undefined && envValue.length > 0) {
      return { value: envValue, source: 'environment' };
    }
  }
  if (provider === 'oracle-cloud' && field === 'oracleCompartmentId' && env.ORACLE_COMPARTMENT_OCID)
    return { value: env.ORACLE_COMPARTMENT_OCID, source: 'environment' };
  return { source: 'missing' };
}

/**
 * Credential values for one Provider and Capability.
 *
 * The file is decoded once per file version. Changes to credentials or the
 * master key apply on the next lookup without restarting the API.
 */
export class CredentialStore {
  private localSnapshot?: { version: string; key: string | undefined; file: CredentialsFile };

  private localCredentials(): CredentialsFile {
    const stat = statSync(this.filePath, { bigint: true, throwIfNoEntry: false });
    if (!stat) {
      this.localSnapshot = undefined;
      return {};
    }
    const version = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    const key = masterKey();
    if (this.localSnapshot?.version === version && this.localSnapshot.key === key)
      return this.localSnapshot.file;
    const file = decodeCredentialsFile(this.filePath, key);
    this.localSnapshot = { version, key, file };
    return file;
  }

  constructor(private readonly filePath: string = credentialsFilePath()) {
    // Validate at boot: a malformed file fails closed instead of quietly
    // answering "unconfigured" (a guard that passes when its input is broken
    // is a false green). Hosted Control state replaces the file.
    if (!getHostedState()) this.localCredentials();
  }

  /** The account names stored for one Provider: the implicit default first. */
  accounts(provider: string): string[] {
    if (getHostedState() && isProviderName(provider)) {
      return hostedAccounts(provider).map(({ account }) => account);
    }
    const providerEntry = asRecord(this.localCredentials()[provider]);
    const stored = Object.keys(providerEntry).filter((key) => {
      if (key === DEFAULT_ACCOUNT) return false;
      const entry = asRecord(providerEntry[key]);
      if (Object.keys(entry).length === 0) return true;
      // A legacy Capability entry is not an account: it holds plain fields,
      // not Capability keys or account metadata.
      return Object.keys(entry).some(
        (inner) => inner === '__meta' || (CAPABILITIES as readonly string[]).includes(inner),
      );
    });
    return [DEFAULT_ACCOUNT, ...stored];
  }

  accountIdentity(provider: ProviderName, account: string): string {
    if (account === DEFAULT_ACCOUNT) return DEFAULT_ACCOUNT;
    const hosted = hostedIdentity(provider, account);
    if (hosted) return hosted;
    const entry = asRecord(asRecord(this.localCredentials()[provider])[account]);
    const id = asRecord(entry.__meta).id;
    return typeof id === 'string' ? id : `label:${account}`;
  }

  get(
    provider: string,
    feature: Capability,
    fields: readonly string[],
    account: string = DEFAULT_ACCOUNT,
  ): Credentials {
    const file = getHostedState() ? (hostedCredentials() ?? {}) : this.localCredentials();
    const credentials = Object.fromEntries(
      fields.flatMap((field) => {
        const { value } = resolveCredentialField(file, provider, feature, field, account);
        return value === undefined ? [] : [[field, value]];
      }),
    );
    if (provider !== 'cloudflare' || feature === 'notifications') return credentials;
    const id = resolveCredentialField(
      file,
      provider,
      feature,
      cloudflareAccountField,
      account,
    ).value;
    if (!id) return credentials;
    const entry = asRecord(asRecord(file[provider])[account]);
    const binding = asRecord(entry.storage)[cloudflareAccountField];
    if (typeof binding !== 'string' || binding.toLowerCase() !== id.toLowerCase())
      return credentials;
    const candidates = cloudflareCandidates(readCloudflareTokens(file), id.toLowerCase());
    if (candidates.length === 0) return credentials;
    for (const field of [cloudflareTokenField, cloudflareIssuerField] as const) {
      if (!fields.includes(field)) continue;
      const explicit = resolveCredentialField(
        file,
        provider,
        feature,
        field,
        account,
        process.env,
        false,
      ).value;
      const matching = candidates.find(({ value }) => value === explicit);
      const manual =
        explicit && (!matching || field === cloudflareIssuerField)
          ? [{ ...matching, value: explicit, explicitIssuer: field === cloudflareIssuerField }]
          : [];
      attachCloudflareAuth(
        credentials,
        field,
        field === cloudflareIssuerField
          ? [...manual, ...candidates.filter(({ value }) => value !== explicit)]
          : [...candidates, ...manual],
      );
    }
    return credentials;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/**
 * The environment variable that holds one Credential field:
 * `cloudflareApiToken` → `CLOUDFLARE_API_TOKEN`.
 */
export function fieldEnvName(field: string): string {
  return field
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, '_');
}

/** Read the Credentials file; a missing file is an empty document, a malformed one throws. */
export function readCredentialsFile(filePath: string): CredentialsFile {
  if (!existsSync(filePath)) return {};

  return decodeCredentialsFile(filePath, masterKey());
}

function decodeCredentialsFile(filePath: string, key: string | undefined): CredentialsFile {
  let contents: string;
  try {
    contents = readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const raw: unknown = decodeSecretDocument(contents, key);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Credentials file ${filePath} must hold a JSON object`);
  }
  return raw as CredentialsFile;
}
