import { createDecipheriv, scryptSync } from 'node:crypto';

/**
 * Readers for the two Credential encodings the Hub snapshot carries.
 *
 * Neither is Ostia's envelope: the hosted D1 rows are per-field AES-GCM
 * ciphertexts from Hub's state service, and the local Credentials file is a
 * scrypt+AES-GCM document envelope. Both decrypt only in memory, and a
 * failure is a typed error the mapping turns into a reconnect, never an
 * empty value.
 */

/** The base64url 32-byte key of the hosted Control state field encryption. */
export const HUB_STATE_KEY_ENV = 'OSTIA_IMPORT_HUB_STATE_KEY';
/** The master key of Hub's local Credentials document envelope. */
export const HUB_MASTER_KEY_ENV = 'OSTIA_IMPORT_HUB_MASTER_KEY';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;
const LEGACY_SCRYPT = { n: 2 ** 14, r: 8, p: 1 };

export class LegacyCredentialError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'LegacyCredentialError';
  }
}

/**
 * The authenticated context Hub bound to one hosted field.
 *
 * Hub kept the original AAD for rows written before Accounts existed: the
 * account id is only appended when it is present and not the default.
 */
export function hostedFieldContext(row: {
  provider: string;
  capability: string;
  field: string;
  accountId?: string;
}): string {
  const address: string[] = [row.provider, row.capability, row.field];
  if (row.accountId && row.accountId !== 'default') address.push(row.accountId);
  return JSON.stringify(address);
}

/** Reads the hosted-state key from an environment map, or undefined when unset. */
export function hubStateKey(env: Record<string, string | undefined>): string | undefined {
  const value = env[HUB_STATE_KEY_ENV];
  return value === undefined || value === '' ? undefined : value;
}

/** Reads the Credentials document master key from an environment map. */
export function hubMasterKey(env: Record<string, string | undefined>): string | undefined {
  const value = env[HUB_MASTER_KEY_ENV];
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Decrypts one hosted D1 Credential field.
 *
 * The ciphertext is base64url(nonce | tag | ciphertext); a wrong key, a
 * moved row or a truncated value fails authentication.
 */
export function decryptHostedField(
  ciphertext: string,
  row: { provider: string; capability: string; field: string; accountId?: string },
  encodedKey: string,
): string {
  const key = Buffer.from(encodedKey, 'base64url');
  if (key.length !== KEY_BYTES)
    throw new LegacyCredentialError('The hosted state key is not 32 bytes');
  try {
    const data = Buffer.from(ciphertext, 'base64url');
    if (data.length <= NONCE_BYTES + TAG_BYTES) {
      throw new Error('The ciphertext is truncated');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, NONCE_BYTES));
    decipher.setAuthTag(data.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    decipher.setAAD(Buffer.from(hostedFieldContext(row), 'utf8'));
    return Buffer.concat([
      decipher.update(data.subarray(NONCE_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  } catch (error) {
    throw new LegacyCredentialError('The hosted Credential field did not decrypt', {
      cause: error,
    });
  } finally {
    key.fill(0);
  }
}

type SecretEnvelope = {
  v: number;
  enc: string;
  salt: string;
  iv: string;
  tag: string;
  data: string;
  n?: number;
  r?: number;
  p?: number;
};

function isSecretEnvelope(value: unknown): value is SecretEnvelope {
  const envelope = value as SecretEnvelope | null;
  return (
    typeof value === 'object' &&
    value !== null &&
    envelope?.v === 2 &&
    envelope.enc === 'aes-256-gcm' &&
    typeof envelope.data === 'string'
  );
}

/**
 * Decodes Hub's local Credentials document, decrypting the envelope when it
 * is one and the master key is available.
 */
export function decodeHubCredentialsDocument(raw: string, masterKey?: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new LegacyCredentialError('The Credentials document is not JSON', { cause: error });
  }
  if (!isSecretEnvelope(parsed)) return parsed;
  if (masterKey === undefined) {
    throw new LegacyCredentialError(
      'The Credentials document is encrypted; no master key was given',
    );
  }
  const envelope = parsed;
  const params =
    Number.isInteger(envelope.n) && Number.isInteger(envelope.r) && Number.isInteger(envelope.p)
      ? { n: envelope.n as number, r: envelope.r as number, p: envelope.p as number }
      : LEGACY_SCRYPT;
  let key: Buffer | undefined;
  try {
    key = scryptSync(masterKey, Buffer.from(envelope.salt, 'base64'), KEY_BYTES, {
      N: params.n,
      r: params.r,
      p: params.p,
      maxmem: SCRYPT_MAXMEM,
    });
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString('utf8'));
  } catch (error) {
    throw new LegacyCredentialError('The Credentials document did not decrypt', { cause: error });
  } finally {
    key?.fill(0);
  }
}
