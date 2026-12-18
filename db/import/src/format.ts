import { createHash } from 'node:crypto';

/** The export manifest format this reader understands (Wave 7.1). */
export const SNAPSHOT_FORMAT_VERSION = 1;
/** The plaintext bundle format inside the encrypted snapshot. */
export const BUNDLE_FORMAT_VERSION = 1;
/** The snapshot envelope version and magic (see docs/migration/wave7/01-export.md). */
export const SNAPSHOT_MAGIC = 'OSTIAEXP';
export const SNAPSHOT_ENVELOPE_VERSION = 1;
export const SNAPSHOT_SALT_BYTES = 16;
export const SNAPSHOT_IV_BYTES = 12;
export const SNAPSHOT_TAG_BYTES = 16;

/**
 * Canonical JSON, byte-identical to the export tool's encoding.
 *
 * It is a format primitive (sorted keys, explicit bigint/bytes markers), not a
 * shared implementation: the import side must read what any 7.1 export wrote,
 * including one from an older tool version.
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

/** A prefixed SHA-256 digest: the algorithm travels with the value. */
export function sha256Hex(data: string | Uint8Array): string {
  return 'sha256:' + createHash('sha256').update(data).digest('hex');
}

/** The checksum of a set of units: a stable digest of their ids and checksums. */
export function rollupChecksum(entries: readonly { id: string; checksum: string }[]): string {
  const hash = createHash('sha256');
  for (const entry of [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    hash.update(entry.id + '\t' + entry.checksum + '\n');
  }
  return 'sha256:' + hash.digest('hex');
}

/** A deterministic UUID for a source record, so a retry writes the same row. */
export function deterministicUuid(...parts: string[]): string {
  const hex = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  const versioned = hex.slice(0, 12) + '4' + hex.slice(13, 16) + '8' + hex.slice(17, 32);
  return [
    versioned.slice(0, 8),
    versioned.slice(8, 12),
    versioned.slice(12, 16),
    versioned.slice(16, 20),
    versioned.slice(20, 32),
  ].join('-');
}

/** Parses an ISO timestamp, refusing anything the database would reinterpret. */
export function parseIso(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(field + ' must be an ISO timestamp');
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(field + ' is not an ISO timestamp: ' + value);
  return new Date(time).toISOString();
}

/** Parses an ISO timestamp or answers null for a missing one. */
export function parseIsoOrNull(value: unknown, field: string): string | null {
  return value === null || value === undefined ? null : parseIso(value, field);
}

/** A JSON object, or a typed failure - never a silent cast of an array or scalar. */
export function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(field + ' must be a JSON object');
  }
  return value as Record<string, unknown>;
}

/** A non-empty string field, or a typed failure. */
export function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '')
    throw new Error(field + ' must be a non-empty string');
  return value;
}

/** An integer field (SQLite may hand back a safe number or a bigint). */
export function asInteger(value: unknown, field: string): number {
  const parsed = typeof value === 'bigint' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) {
    throw new Error(field + ' must be an integer');
  }
  return parsed;
}

/** Truncates free text that came from the legacy system before it reaches audit. */
export function truncate(value: string, limit = 200): string {
  return value.length > limit ? value.slice(0, limit) + '...' : value;
}
