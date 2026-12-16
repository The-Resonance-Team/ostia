/**
 * The audit boundary: metadata written to the audit trail is redacted before
 * it reaches the database.
 *
 * A field whose name looks secret is replaced and long strings are truncated,
 * so a caller cannot accidentally persist a Credential value in the audit
 * trail. Objects and arrays are walked too: a value nested under a harmless
 * key is still redacted by its own key, and a structure deeper than the limit
 * is dropped rather than passed through unread.
 */
export function redactAuditMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  return redactRecord(metadata, 0);
}

/**
 * Audit keys that could carry secret material; they are replaced, never
 * stored. The key pattern is deliberately specific (apiKey, privateKey,
 * sessionKey, ...) so non-secret identifiers such as idempotencyKey, keyId or
 * fromKeyVersion stay readable in the audit trail.
 */
const SECRET_METADATA_KEY =
  /value|secret|token|password|passphrase|credential|ciphertext|wrapped|nonce|auth.?tag|authorization|cookie|bearer|signature|hmac|(?:api|access|private|signing|encryption|master|session)[-_]?key/iu;
const MAX_METADATA_STRING = 200;
const MAX_METADATA_DEPTH = 8;

function redactRecord(metadata: Record<string, unknown>, depth: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => {
      if (SECRET_METADATA_KEY.test(key)) return [key, '[REDACTED]'];
      return [key, redactValue(value, depth)];
    }),
  );
}

function redactValue(value: unknown, depth: number): unknown {
  if (depth >= MAX_METADATA_DEPTH) return '[TRUNCATED]';
  if (typeof value === 'string') {
    return value.length > MAX_METADATA_STRING ? value.slice(0, MAX_METADATA_STRING) + '...' : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, depth + 1));
  return redactRecord(value as Record<string, unknown>, depth + 1);
}
