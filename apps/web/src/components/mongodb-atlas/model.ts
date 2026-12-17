import type {
  AtlasInventoryReport,
  AtlasInventoryResource,
  AtlasVerification,
} from '@ostia/contracts';

export type MetadataPair = readonly [string, string];

export function resourceMetadata(entry: AtlasInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

export function inventoryState(report: AtlasInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

export function inventoryLabel(report: AtlasInventoryReport | undefined): string {
  if (report === undefined) return 'Cluster inventory unavailable';
  if (report.partial) return 'Partial inventory: one project could not be read';
  const projects = report.projects.filter(({ state }) => state === 'ok').length;
  return `${report.resources.length} cluster(s) in ${projects} project(s)`;
}

/** Projects that could not be read, with their reason. */
export function unavailableProjects(report: AtlasInventoryReport | undefined) {
  return (report?.projects ?? []).filter(({ state }) => state === 'unavailable');
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

export function verificationTone(verification: AtlasVerification | undefined): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}
