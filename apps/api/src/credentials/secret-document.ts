import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Encode and decode the Credentials document, optionally encrypted at rest.
 *
 * With a master key the document is AES-256-GCM encrypted (key derived with
 * scrypt from the master key and a per-file salt) and stored as an envelope;
 * without one it stays plain JSON, so a dev run works unchanged. A file is
 * always decoded by its own shape, so an existing plaintext file keeps
 * working after a master key is configured, and an encrypted file without the
 * key fails closed instead of being read as empty.
 */
const ENVELOPE_VERSION = 2;
const ALGORITHM = 'aes-256-gcm';

/** The shortest master key accepted: a short one is a weak key, not a typo away from a strong one. */
export const MIN_MASTER_KEY_LENGTH = 16;

/** The environment variable holding the master key for encryption at rest. */
export const MASTER_KEY_ENV = 'CONTROL_MASTER_KEY';

/**
 * The master key from the environment, or undefined for plaintext storage.
 *
 * A key shorter than {@link MIN_MASTER_KEY_LENGTH} throws at boot: scrypt
 * stretches any input, but a short key still starts from too little entropy.
 */
export function masterKey(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const key = env[MASTER_KEY_ENV];
  if (key === undefined || key.length === 0) return undefined;
  if (key.length < MIN_MASTER_KEY_LENGTH) {
    throw new Error(
      `${MASTER_KEY_ENV} must be at least ${MIN_MASTER_KEY_LENGTH} characters (got ${key.length})`,
    );
  }
  return key;
}

/** The scrypt cost parameters, stored in the envelope so a future change still decodes old files. */
type ScryptParams = {
  readonly n: number;
  readonly r: number;
  readonly p: number;
};

/**
 * The cost of deriving one key from a master key.
 *
 * N=2^17 with r=8 needs 128 MiB of memory and about a second of CPU, so a
 * brute-force over a stolen file pays that per guess. `maxmem` is raised
 * because Node's default cap (32 MiB) refuses this N.
 */
const SCRYPT: ScryptParams = { n: 2 ** 17, r: 8, p: 1 };
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

/** What an envelope without stored parameters was written with: N=2^14, r=8, p=1. */
const LEGACY_SCRYPT: ScryptParams = { n: 2 ** 14, r: 8, p: 1 };

type Envelope = {
  readonly v: number;
  readonly enc: typeof ALGORITHM;
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
  /** The scrypt cost; absent in envelopes written before it was stored. */
  readonly n?: number;
  readonly r?: number;
  readonly p?: number;
};

/** Serialize one document, encrypted when a master key is given. */
export function encodeSecretDocument(document: unknown, key?: string): string {
  const plaintext = JSON.stringify(document);
  if (key === undefined) return plaintext;

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, deriveKey(key, salt, SCRYPT), iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const envelope: Envelope = {
    v: ENVELOPE_VERSION,
    enc: ALGORITHM,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
    ...SCRYPT,
  };
  return JSON.stringify(envelope);
}

/**
 * Parse one document, decrypting it when it is an envelope.
 *
 * An encrypted document without a master key, or one that fails
 * authentication (wrong key or a modified file), throws: the caller must see
 * the failure, never an empty Credentials document.
 */
export function decodeSecretDocument(raw: string, key?: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  if (!isEnvelope(parsed)) return parsed;
  if (key === undefined) {
    throw new Error(`The Credentials file is encrypted; set ${MASTER_KEY_ENV} to read it`);
  }
  const salt = Buffer.from(parsed.salt, 'base64');
  const decipher = createDecipheriv(
    ALGORITHM,
    deriveKey(key, salt, scryptParamsOf(parsed)),
    Buffer.from(parsed.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString('utf8'));
}

function deriveKey(key: string, salt: Buffer, { n, r, p }: ScryptParams): Buffer {
  return scryptSync(key, salt, 32, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
}

/** The envelope's own cost parameters, or the legacy defaults when it predates them. */
function scryptParamsOf(envelope: Envelope): ScryptParams {
  const { n, r, p } = envelope;
  if (isPositiveInteger(n) && isPositiveInteger(r) && isPositiveInteger(p)) return { n, r, p };
  return LEGACY_SCRYPT;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isEnvelope(value: unknown): value is Envelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Envelope).v === ENVELOPE_VERSION &&
    (value as Envelope).enc === ALGORITHM &&
    typeof (value as Envelope).data === 'string'
  );
}
