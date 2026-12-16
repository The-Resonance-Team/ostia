import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { CredentialContext } from './envelope';

/** The key that wraps data keys. It never enters the database. */
export type WrappedDek = { readonly keyVersion: string; readonly wrappedDek: Buffer };

export interface Keyring {
  /** The version new encryptions use. */
  activeKeyVersion(): string;
  /** Wraps one DEK under the active (or named) key version. */
  wrap(dek: Buffer, context: CredentialContext, keyVersion?: string): Promise<WrappedDek>;
  /** Unwraps a DEK, failing closed when the version is unavailable or the AAD differs. */
  unwrap(wrappedDek: Buffer, keyVersion: string, context: CredentialContext): Promise<Buffer>;
}

/** The KMS/keyring could not do its job; callers must fail closed. */
export class KeyUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'KeyUnavailableError';
  }
}

/** The environment variable holding the keyring: a JSON object kid -> base64url key. */
export const KMS_KEYS_ENV = 'OSTIA_KMS_KEYS';
/** The environment variable naming the version new writes use. */
export const KMS_ACTIVE_KEY_ENV = 'OSTIA_KMS_ACTIVE_KEY';

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function contextDigest(context: CredentialContext): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        workspaceId: context.workspaceId,
        provider: context.provider,
        account: context.account,
        capability: context.capability,
        field: context.field,
        version: context.version,
      }),
      'utf8',
    )
    .digest('base64url');
}

function kekAad(keyVersion: string, context: CredentialContext): Buffer {
  return Buffer.from(`ostia:kek:${keyVersion}:${contextDigest(context)}`, 'utf8');
}

/**
 * A keyring backed by versioned 256-bit keys from the environment.
 *
 * Versions make rotation explicit: a ciphertext names the version that
 * wrapped it, an old version stays available until every row has rotated,
 * and a missing version fails closed. The keys are secrets: they are read
 * from the environment, never stored in the repository or the database.
 */
export class EnvKeyring implements Keyring {
  private readonly keys: ReadonlyMap<string, Buffer>;
  private readonly active: string;

  constructor(keys: ReadonlyMap<string, Buffer>, active: string) {
    if (keys.size === 0) throw new Error('A keyring needs at least one key version');
    for (const [version, key] of keys) {
      if (key.length !== KEY_BYTES) {
        throw new Error(`Key version ${version} must be ${KEY_BYTES} bytes`);
      }
    }
    if (!keys.has(active)) throw new Error(`Active key version ${active} is not in the keyring`);
    this.keys = keys;
    this.active = active;
  }

  /** Reads the keyring from the environment; malformed configuration throws. */
  static fromEnvironment(env: Record<string, string | undefined>): EnvKeyring {
    const encoded = env[KMS_KEYS_ENV];
    const active = env[KMS_ACTIVE_KEY_ENV];
    if (!encoded || !active)
      throw new Error(`${KMS_KEYS_ENV} and ${KMS_ACTIVE_KEY_ENV} are required`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(encoded);
    } catch {
      throw new Error(`${KMS_KEYS_ENV} must be a JSON object of key version to base64url key`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(`${KMS_KEYS_ENV} must be a JSON object of key version to base64url key`);
    }
    const keys = new Map<string, Buffer>();
    for (const [version, value] of Object.entries(parsed)) {
      if (typeof value !== 'string') throw new Error(`Key version ${version} must be a string`);
      keys.set(version, Buffer.from(value, 'base64url'));
    }
    return new EnvKeyring(keys, active);
  }

  activeKeyVersion(): string {
    return this.active;
  }

  async wrap(
    dek: Buffer,
    context: CredentialContext,
    keyVersion = this.active,
  ): Promise<WrappedDek> {
    const key = this.keys.get(keyVersion);
    if (!key) throw new KeyUnavailableError(`Key version ${keyVersion} is not available`);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, nonce);
    cipher.setAAD(kekAad(keyVersion, context));
    const ciphertext = Buffer.concat([cipher.update(dek), cipher.final()]);
    return {
      keyVersion,
      wrappedDek: Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]),
    };
  }

  async unwrap(
    wrappedDek: Buffer,
    keyVersion: string,
    context: CredentialContext,
  ): Promise<Buffer> {
    const key = this.keys.get(keyVersion);
    if (!key) throw new KeyUnavailableError(`Key version ${keyVersion} is not available`);
    try {
      const nonce = wrappedDek.subarray(0, NONCE_BYTES);
      const tag = wrappedDek.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
      const ciphertext = wrappedDek.subarray(NONCE_BYTES + TAG_BYTES);
      const decipher = createDecipheriv(ALGORITHM, key, nonce);
      decipher.setAAD(kekAad(keyVersion, context));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (error) {
      throw new KeyUnavailableError(`Key version ${keyVersion} could not unwrap the data key`, {
        cause: error,
      });
    }
  }
}

/** A keyring that refuses every operation: the API boots, Credentials fail closed. */
export class UnavailableKeyring implements Keyring {
  activeKeyVersion(): string {
    throw new KeyUnavailableError('The Credential key service is not configured');
  }
  async wrap(): Promise<WrappedDek> {
    throw new KeyUnavailableError('The Credential key service is not configured');
  }
  async unwrap(): Promise<Buffer> {
    throw new KeyUnavailableError('The Credential key service is not configured');
  }
}

/** The keyring for this process: configured keys, or one that fails closed. */
export function keyringFromEnvironment(env: Record<string, string | undefined>): Keyring {
  if (!env[KMS_KEYS_ENV] && !env[KMS_ACTIVE_KEY_ENV]) return new UnavailableKeyring();
  return EnvKeyring.fromEnvironment(env);
}
