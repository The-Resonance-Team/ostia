import type {
  SentryInventoryReport,
  SentryInventoryResource,
  SentryScope,
  SentryVerification,
} from '@ostia/contracts';

/** One metadata pair as the inventory list shows it. */
export type MetadataPair = readonly [string, string];

/** Every metadata pair of a resource, values stringified. */
export function resourceMetadata(entry: SentryInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

/** The inventory judgement: partial is not ready and empty is a real answer. */
export function inventoryState(report: SentryInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

/** One line for the inventory summary, never a fake count. */
export function inventoryLabel(report: SentryInventoryReport | undefined): string {
  if (report === undefined) return 'Resource inventory unavailable';
  if (report.partial) return 'Partial inventory: some organizations could not be read';
  return `${report.resources.length} resource(s) in ${report.pages} page(s)`;
}

/** The organization scope as one line; without one every visible organization. */
export function scopeLabel(scope: SentryScope): string {
  return scope.organization === undefined
    ? 'all visible organizations'
    : `organization ${scope.organization}`;
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

/** Only a verified read is ok; a rejection is its own tone and the rest unknown. */
export function verificationTone(verification: SentryVerification | undefined): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}
