import type {
  GoogleCloudInventoryReport,
  GoogleCloudInventoryResource,
  GoogleCloudScope,
  GoogleCloudVerification,
} from '@ostia/contracts';

/** One metadata pair as the inventory list shows it. */
export type MetadataPair = readonly [string, string];

/** Every metadata pair of a resource, values stringified. */
export function resourceMetadata(entry: GoogleCloudInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

/** The inventory judgement: partial is not ready and empty is a real answer. */
export function inventoryState(report: GoogleCloudInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

/** One line for the inventory summary, never a fake count. */
export function inventoryLabel(report: GoogleCloudInventoryReport | undefined): string {
  if (report === undefined) return 'Asset inventory unavailable';
  if (report.partial) return 'Partial inventory: some services could not be read';
  return `${report.resources.length} asset(s) in ${report.pages} page(s)`;
}

/** The project or organization scope as one line. */
export function scopeLabel(scope: GoogleCloudScope): string {
  if (scope.organizationId !== undefined) return `organization ${scope.organizationId}`;
  return `project ${scope.projectId ?? ''}`;
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

/** Only a verified read is ok; a rejection is its own tone and the rest unknown. */
export function verificationTone(
  verification: GoogleCloudVerification | undefined,
): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}
