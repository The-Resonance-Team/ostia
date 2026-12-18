import { asRecord } from './format';

/** One value found in Hub's local Credentials document. */
export type LocalCredentialEntry =
  | {
      kind: 'account';
      provider: string;
      account: string;
      externalId?: string;
      note: string | null;
      email: string | null;
    }
  | {
      kind: 'field';
      provider: string;
      account: string;
      capability: string;
      field: string;
      value: string;
      /** True when the document used the pre-Account shape. */
      legacy: boolean;
    };

const CAPABILITY_HINT = new Set([
  'notifications',
  'network',
  'database',
  'storage',
  'cache',
  'queue',
  'compute',
  'monitoring',
  'ai',
  'search',
  '__shared',
]);

/**
 * Walks Hub's Credentials document, preserving its own distinctions.
 *
 * A Provider entry may hold Account entries (the current shape), or
 * Capability entries directly (the legacy shape with no Account). The legacy
 * shape becomes the `default` Account and is flagged, so the mapping sends it
 * to review instead of silently treating it as a real Account.
 */
export function walkCredentialsDocument(document: Record<string, unknown>): LocalCredentialEntry[] {
  const entries: LocalCredentialEntry[] = [];
  for (const [provider, providerValue] of Object.entries(document)) {
    if (provider.startsWith('__')) continue;
    const providerEntry = asRecordOrEmpty(providerValue);
    for (const [name, value] of Object.entries(providerEntry)) {
      if (typeof value === 'string') {
        // A Provider-wide field: Hub applied it to every Capability.
        entries.push({
          kind: 'field',
          provider,
          account: 'default',
          capability: '__shared',
          field: name,
          value,
          legacy: true,
        });
        continue;
      }
      const entry = asRecordOrEmpty(value);
      if (isAccountEntry(entry)) {
        const meta = asRecordOrEmpty(entry.__meta);
        const externalId = typeof meta.id === 'string' && meta.id !== '' ? meta.id : undefined;
        entries.push({
          kind: 'account',
          provider,
          account: name,
          ...(externalId === undefined ? {} : { externalId }),
          note: typeof meta.note === 'string' ? meta.note : null,
          email: typeof meta.email === 'string' ? meta.email : null,
        });
        for (const [capability, fields] of Object.entries(entry)) {
          if (capability === '__meta') continue;
          for (const [field, fieldValue] of Object.entries(asRecordOrEmpty(fields))) {
            if (typeof fieldValue !== 'string' || fieldValue === '') continue;
            entries.push({
              kind: 'field',
              provider,
              account: name,
              capability,
              field,
              value: fieldValue,
              legacy: name === 'default',
            });
          }
        }
      } else {
        // Legacy Capability entry directly under the Provider.
        for (const [field, fieldValue] of Object.entries(entry)) {
          if (typeof fieldValue !== 'string' || fieldValue === '') continue;
          entries.push({
            kind: 'field',
            provider,
            account: 'default',
            capability: name,
            field,
            value: fieldValue,
            legacy: true,
          });
        }
      }
    }
  }
  return entries;
}

function asRecordOrEmpty(value: unknown): Record<string, unknown> {
  try {
    return asRecord(value, 'credentials');
  } catch {
    return {};
  }
}

/**
 * Whether a Provider entry's child is an Account (Capability keys under it)
 * rather than a single Capability's field bag.
 */
function isAccountEntry(entry: Record<string, unknown>): boolean {
  if ('__meta' in entry) return true;
  const keys = Object.keys(entry);
  if (keys.length === 0) return true;
  return keys.some(
    (key) =>
      CAPABILITY_HINT.has(key) ||
      (typeof entry[key] === 'object' && entry[key] !== null && !Array.isArray(entry[key])),
  );
}
