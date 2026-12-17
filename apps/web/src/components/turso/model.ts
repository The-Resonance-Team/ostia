import type {
  TursoInventoryReport,
  TursoInventoryResource,
  TursoOrganizationState,
  TursoVerification,
} from '@ostia/contracts';

export type MetadataPair = readonly [string, string];

export function resourceMetadata(entry: TursoInventoryResource): MetadataPair[] {
  return Object.entries(entry.metadata ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.join(', ') : String(value),
  ]);
}

/**
 * The database allowance line.
 *
 * Null is unmeasured (one organization's usage was refused), never zero:
 * the most constrained organization cannot be named from a partial answer.
 */
export function headroomLabel(percent: number | null | undefined): string {
  if (percent === null || percent === undefined) return 'Database allowance unverified';
  if (percent <= 0) return 'Database allowance exhausted';
  if (percent < 20) return `${percent}% of the database allowance left (low)`;
  return `${percent}% of the database allowance left`;
}

export type InventoryState = 'unavailable' | 'partial' | 'empty' | 'ready';

export function inventoryState(report: TursoInventoryReport | undefined): InventoryState {
  if (report === undefined) return 'unavailable';
  if (report.partial) return 'partial';
  return report.resources.length === 0 ? 'empty' : 'ready';
}

/** Organizations ordered as read, keeping an unknown headroom visible. */
export function organizationRows(
  report: TursoInventoryReport | undefined,
): TursoOrganizationState[] {
  return [...(report?.organizations ?? [])];
}

export type VerificationTone = 'ok' | 'rejected' | 'unknown';

export function verificationTone(verification: TursoVerification | undefined): VerificationTone {
  if (verification === undefined) return 'unknown';
  if (verification.state === 'verified') return 'ok';
  if (verification.state === 'rejected') return 'rejected';
  return 'unknown';
}
