import { createHash } from 'node:crypto';

/** The manifest format this tool writes. A reader checks it before parsing fields. */
export const EXPORT_FORMAT_VERSION = 1;
/** The bundle (plaintext snapshot) format inside the encrypted snapshot. */
export const BUNDLE_FORMAT_VERSION = 1;
export const EXPORT_TOOL_NAME = 'ostia-export';
/** The export tool's own version, independent of the manifest format version. */
export const EXPORT_TOOL_VERSION = '0.1.0';

/**
 * The shortest export passphrase accepted.
 *
 * The snapshot key is stretched with scrypt, but a short passphrase still
 * starts from too little entropy; the same floor as the Credentials master key.
 */
export const MIN_PASSPHRASE_LENGTH = 16;

/**
 * Manifest fields that intentionally differ between two exports of the same
 * data: a fresh run id and timestamps, and the snapshot's random salt, IV,
 * authentication tag and ciphertext checksum. Every other field must be
 * byte-for-byte reproducible, which the tests check.
 */
export const RANDOMIZED_MANIFEST_FIELDS = [
  'run.id',
  'run.startedAt',
  'run.completedAt',
  'ttl.expiresAt',
  'snapshot.cipher.aad',
  'snapshot.cipher.salt',
  'snapshot.cipher.iv',
  'snapshot.cipher.tag',
  'snapshot.cipher.checksum',
] as const;

/**
 * Canonical JSON for hashing and for row files.
 *
 * Object keys are sorted, so two rows with the same values serialize the same
 * way regardless of column order or driver. SQLite values that JSON cannot
 * carry keep their identity: BLOBs become a base64 marker and big integers a
 * decimal marker instead of silently losing precision.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      return Number.isFinite(value)
        ? JSON.stringify(value)
        : JSON.stringify({ $number: String(value) });
    case 'bigint':
      return JSON.stringify({ $bigint: value.toString() });
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (value instanceof Uint8Array) {
        return JSON.stringify({ $bytes: Buffer.from(value).toString('base64') });
      }
      if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
      const record = value as Record<string, unknown>;
      return (
        '{' +
        Object.keys(record)
          .sort()
          .map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key]))
          .join(',') +
        '}'
      );
    }
    default:
      throw new Error('Unsupported value in canonical JSON: ' + typeof value);
  }
}

/** A prefixed SHA-256 digest: the algorithm is part of the recorded value. */
export function sha256Hex(data: string | Uint8Array): string {
  return 'sha256:' + createHash('sha256').update(data).digest('hex');
}

/**
 * The checksum of a set of units: a stable digest of their ids and checksums.
 *
 * Sorting by id makes it independent of export order, and rolling up the unit
 * digests (rather than concatenating the content) keeps it cheap.
 */
export function rollupChecksum(entries: readonly { id: string; checksum: string }[]): string {
  const hash = createHash('sha256');
  for (const entry of [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    hash.update(entry.id + '\t' + entry.checksum + '\n');
  }
  return 'sha256:' + hash.digest('hex');
}

/** Parses a TTL such as 30s, 15m, 24h or 7d into seconds. */
export function parseTtl(value: string): number {
  const match = /^(\d+)([smhd])$/u.exec(value);
  if (!match) throw new Error('TTL must look like 30s, 15m, 24h or 7d: ' + value);
  const amount = Number(match[1]);
  const unit = match[2];
  const seconds = unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
  const ttl = amount * seconds;
  if (!Number.isSafeInteger(ttl) || ttl <= 0) throw new Error('TTL must be a positive duration');
  return ttl;
}
