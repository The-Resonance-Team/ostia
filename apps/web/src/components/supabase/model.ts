import type {
  SupabaseActionName,
  SupabaseInventoryReport,
  SupabaseInventoryResource,
  SupabaseVerification,
} from '@ostia/contracts';

export type MetadataPair = readonly [string, string];

export function resourceMetadata(entry: SupabaseInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

export function inventoryState(report: SupabaseInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

export function inventoryLabel(report: SupabaseInventoryReport | undefined): string {
  if (report === undefined) return 'Supabase inventory unavailable';
  if (report.partial) return 'Partial inventory: one surface could not be read';
  return `${report.resources.length} resource(s) read`;
}

/** Services that could not be read, with their reason. */
export function unavailableServices(report: SupabaseInventoryReport | undefined) {
  return (report?.services ?? []).filter(({ state }) => state === 'unavailable');
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

export function verificationTone(verification: SupabaseVerification | undefined): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}

/** The actions the product really serves; the rest stay configuration-only. */
export const SUPABASE_BUCKET_ACTIONS: readonly SupabaseActionName[] = [
  'create-bucket',
  'delete-bucket',
];

export function bucketActionSupported(action: SupabaseActionName): boolean {
  return SUPABASE_BUCKET_ACTIONS.includes(action);
}
