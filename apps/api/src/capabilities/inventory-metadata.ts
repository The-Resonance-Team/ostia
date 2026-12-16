import type { InventoryMetadata } from '@ostia/contracts';

export function inventoryMetadata(fields: Record<string, InventoryMetadata | null | undefined>) {
  const entries = Object.entries(fields).filter(
    (entry): entry is [string, InventoryMetadata] => entry[1] !== undefined && entry[1] !== null,
  );
  return entries.length ? { metadata: Object.fromEntries(entries) } : {};
}
