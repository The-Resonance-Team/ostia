import { asRecord, asString } from './format';

/**
 * The source-to-target Account identity map.
 *
 * Hub addressed an Account by an opaque ID (a UUID for created Accounts,
 * the literal `default` for the implicit one); Ostia addresses it by a label.
 * Keeping both directions explicit means a Credential written under an old ID
 * lands on the same Account as its metadata, and a label can never be claimed
 * by two source IDs.
 */
export type IdentityMap = {
  /** `provider:externalId` -> Account label. */
  byExternalId: Map<string, string>;
  /** `provider:label` -> external ID. */
  byLabel: Map<string, string>;
  /** Accounts whose source ID and label disagree with an earlier binding. */
  conflicts: Map<string, string>;
  /** Accounts that are the legacy implicit default. */
  legacyDefaults: Set<string>;
  /** Resolves an Account by either its source ID or its label. */
  resolve(provider: string, raw: string): { account: string } | { conflict: string } | undefined;
};

function address(provider: string, value: string): string {
  return provider + ':' + value;
}

export function createIdentityMap(): IdentityMap {
  const byExternalId = new Map<string, string>();
  const byLabel = new Map<string, string>();
  const conflicts = new Map<string, string>();
  const legacyDefaults = new Set<string>();

  return {
    byExternalId,
    byLabel,
    conflicts,
    legacyDefaults,
    resolve(provider, raw) {
      const idKey = address(provider, raw);
      if (conflicts.has(idKey)) return { conflict: conflicts.get(idKey) as string };
      if (legacyDefaults.has(idKey)) return { account: 'default' };
      const byId = byExternalId.get(idKey);
      if (byId !== undefined) return { account: byId };
      const externalId = byLabel.get(idKey);
      if (externalId !== undefined) return { account: raw };
      return undefined;
    },
  };
}

/** Adds one `provider_accounts` row to the identity map. */
export function bindProviderAccount(identities: IdentityMap, row: Record<string, unknown>): void {
  const provider = asString(row.provider, 'provider_accounts.provider');
  const id = asString(row.id, 'provider_accounts.id');
  const label = asString(row.label, 'provider_accounts.label');
  const idKey = provider + ':' + id;
  const labelKey = provider + ':' + label;
  if (id === 'default' || label === 'default') {
    identities.legacyDefaults.add(idKey);
    identities.legacyDefaults.add(labelKey);
    return;
  }
  const existingLabel = identities.byExternalId.get(idKey);
  const existingId = identities.byLabel.get(labelKey);
  if (existingLabel !== undefined && existingLabel !== label) {
    identities.conflicts.set(idKey, 'source id already names ' + existingLabel);
    return;
  }
  if (existingId !== undefined && existingId !== id) {
    identities.conflicts.set(labelKey, 'label already names source id ' + existingId);
    return;
  }
  identities.byExternalId.set(idKey, label);
  identities.byLabel.set(labelKey, id);
}

/** Binds an Account from the local Credentials document's `__meta.id`. */
export function bindLocalAccount(
  identities: IdentityMap,
  provider: string,
  label: string,
  externalId: string,
): void {
  const idKey = address(provider, externalId);
  const labelKey = address(provider, label);
  const existingLabel = identities.byExternalId.get(idKey);
  const existingId = identities.byLabel.get(labelKey);
  if (existingLabel !== undefined && existingLabel !== label) {
    identities.conflicts.set(idKey, 'source id already names ' + existingLabel);
    return;
  }
  if (existingId !== undefined && existingId !== externalId) {
    identities.conflicts.set(labelKey, 'label already names source id ' + existingId);
    return;
  }
  identities.byExternalId.set(idKey, label);
  identities.byLabel.set(labelKey, externalId);
}

/** Reads `__meta.id` from an Account entry, when the legacy file kept one. */
export function localAccountId(entry: Record<string, unknown>): string | undefined {
  const meta = entry.__meta;
  if (typeof meta !== 'object' || meta === null) return undefined;
  const id = asRecord(meta, '__meta').id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}
