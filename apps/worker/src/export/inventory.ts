/**
 * What the Wave 7.1 export covers, grouped by the namespace an importer reads.
 *
 * The hosted tables are exactly Hub's Control D1 schema after migrations
 * 0001-0007 (the redacted fixture in fixtures/migration/wave0/hosted-d1).
 * Every table belongs to one namespace, and the export refuses a source whose
 * table set differs, so schema drift cannot silently drop data.
 */
export const HUB_D1_SCHEMA_VERSION = 'hub-control-d1:0001-0007';

export const D1_NAMESPACES = {
  account: ['provider_accounts', 'credentials'],
  quota: [
    'quota_counts',
    'quota_window',
    'exhausted_quotas',
    'quota_observations',
    'quota_limit_baseline',
  ],
  routing: ['routing_state', 'routing_decisions'],
  flow: ['control_records'],
  audit: ['control_changes', 'health_observations', 'collector_runs'],
  access: ['access_keys'],
} as const satisfies Record<string, readonly string[]>;

export type D1Namespace = keyof typeof D1_NAMESPACES;
export type D1Table = (typeof D1_NAMESPACES)[D1Namespace][number];

/** Every hosted table, sorted; the source must match this set exactly. */
export const D1_TABLES: readonly string[] = Object.values(D1_NAMESPACES).flat().sort();

/** The namespace a hosted table belongs to. */
export function namespaceOfTable(table: string): D1Namespace {
  for (const [namespace, tables] of Object.entries(D1_NAMESPACES)) {
    if ((tables as readonly string[]).includes(table)) return namespace as D1Namespace;
  }
  throw new Error('Unknown hosted table: ' + table);
}

/** Local state files keep one namespace: they are exported as opaque files. */
export const LOCAL_STORAGE_NAMESPACE = 'local-storage';

/**
 * The files Hub's Control API keeps under CONTROL_DATA_DIR.
 *
 * The exporter copies every regular file it finds, not only these; the list is
 * documentation and lets the manifest report a known file that is absent.
 */
export const KNOWN_LOCAL_FILES = [
  'access-keys.sqlite',
  'control-records.sqlite',
  'credential-checks.key',
  'credentials.json',
  'decisions.sqlite',
  'observations.sqlite',
  'quota-counter.json',
  'routing-pin.json',
] as const;
