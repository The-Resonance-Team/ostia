import type {
  GithubInventoryReport,
  GithubInventoryResource,
  GithubScope,
  GithubVerification,
} from '@ostia/contracts';

/** One metadata pair as the inventory list shows it. */
export type MetadataPair = readonly [string, string];

/** Every metadata pair of a resource, values stringified. */
export function resourceMetadata(entry: GithubInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

/** The inventory judgement: partial is not ready and empty is a real answer. */
export function inventoryState(report: GithubInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

/** One line for the inventory summary, never a fake count. */
export function inventoryLabel(report: GithubInventoryReport | undefined): string {
  if (report === undefined) return 'Resource inventory unavailable';
  if (report.partial) return 'Partial inventory: some repositories could not be read';
  return `${report.resources.length} resource(s) in ${report.pages} page(s)`;
}

/** The organization and repository scope as one line; without one the token's own scope. */
export function scopeLabel(scope: GithubScope): string {
  const parts = [
    scope.organization === undefined ? undefined : `organization ${scope.organization}`,
    scope.repository === undefined ? undefined : `repository ${scope.repository}`,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? 'token scope' : parts.join(' · ');
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

/** Only a verified read is ok; a rejection is its own tone and the rest unknown. */
export function verificationTone(verification: GithubVerification | undefined): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}
