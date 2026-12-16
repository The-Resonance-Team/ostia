/**
 * PostgreSQL value normalization.
 *
 * Bun's SQL driver returns int8 as a string, timestamps as Date and jsonb as a
 * parsed value; a test or a different driver may return another shape. Stores
 * map every row through these helpers instead of trusting one driver.
 */
export function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value);
}

export function asIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

export function asIsoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : asIso(value);
}

export function asJson<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
