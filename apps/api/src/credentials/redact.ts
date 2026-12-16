const REDACTED = '[REDACTED]';

/**
 * Replace every Credential value with a fixed placeholder.
 *
 * Use it before any Credential can reach a log or a response. Keys stay
 * visible so a message can still name the missing or present fields; values
 * never do. Nested objects and arrays are walked, so a Provider-grouped map
 * redacts too.
 */
export function redact(value: unknown): unknown {
  if (typeof value === 'string') return REDACTED;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redact(entry)]));
  }
  return value;
}

/**
 * Redact every Credential value that appears in free text.
 *
 * A Credential can leak inside an error message or a URL, so scrub each value
 * from the text before it is logged.
 *
 * Every value is handled, valued longest first: a short value that is a
 * substring of a longer secret must not be replaced first, or the longer
 * occurrence would survive as fragments around the placeholder. Values of one
 * or two characters are still redacted - a leaked token is a leak at any
 * length - and a duplicate is only scrubbed once.
 */
export function redactText(text: string, secrets: readonly string[]): string {
  const ordered = [...new Set(secrets.filter((secret) => secret.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  return ordered.reduce((redacted, secret) => redacted.split(secret).join(REDACTED), text);
}
