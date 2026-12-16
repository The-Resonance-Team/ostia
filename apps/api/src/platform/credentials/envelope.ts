import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Keyring } from './keyring';

/** The address and version a ciphertext is bound to. */
export type CredentialContext = {
  readonly workspaceId: string;
  readonly provider: string;
  readonly account: string;
  readonly capability: string;
  readonly field: string;
  readonly version: number;
};

/** One stored ciphertext: the data is under a DEK, the DEK under a KEK version. */
export type Envelope = {
  readonly keyVersion: string;
  readonly wrappedDek: Buffer;
  readonly nonce: Buffer;
  readonly authTag: Buffer;
  readonly ciphertext: Buffer;
};

export class CredentialDecryptionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CredentialDecryptionError';
  }
}

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const DEK_BYTES = 32;

/**
 * The canonical authenticated context.
 *
 * Sorted keys and a fixed field order make the encoding stable across
 * processes; both encryption layers bind it, so a ciphertext moved to
 * another Workspace, address or row version fails authentication instead of
 * decrypting.
 */
export function canonicalContext(context: CredentialContext): string {
  return JSON.stringify({
    workspaceId: context.workspaceId,
    provider: context.provider,
    account: context.account,
    capability: context.capability,
    field: context.field,
    version: context.version,
  });
}

/** Encrypt one value under a fresh data key, wrapped by the active key version. */
export async function seal(
  plaintext: string,
  context: CredentialContext,
  keyring: Keyring,
): Promise<Envelope> {
  const dek = randomBytes(DEK_BYTES);
  const { keyVersion, wrappedDek } = await keyring.wrap(dek, context);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, dek, nonce);
  cipher.setAAD(Buffer.from(canonicalContext(context), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    keyVersion,
    wrappedDek,
    nonce,
    authTag: cipher.getAuthTag(),
    ciphertext,
  };
}

/**
 * Decrypt one envelope.
 *
 * Any keyring failure (unknown version, KMS unavailable) or authentication
 * failure throws: there is no fallback value, because a caller that gets
 * plaintext on a broken key path is a false green.
 */
export async function open(
  envelope: Envelope,
  context: CredentialContext,
  keyring: Keyring,
): Promise<string> {
  let dek: Buffer;
  try {
    dek = await keyring.unwrap(envelope.wrappedDek, envelope.keyVersion, context);
  } catch (error) {
    throw new CredentialDecryptionError(
      `Key version ${envelope.keyVersion} could not unwrap the Credential`,
      { cause: error },
    );
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, dek, envelope.nonce);
    decipher.setAAD(Buffer.from(canonicalContext(context), 'utf8'));
    decipher.setAuthTag(envelope.authTag);
    return Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new CredentialDecryptionError('The Credential failed authentication');
  } finally {
    dek.fill(0);
  }
}

export const ENVELOPE_SIZES = { nonce: NONCE_BYTES, tag: TAG_BYTES, dek: DEK_BYTES } as const;
