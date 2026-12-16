/**
 * The Context7 usage answer, parsed once for both consumers.
 *
 * The adapter displays headroom from it; the quota collector decides whether
 * the answer verifies the free plan. Keeping the shape here means the two
 * never drift on field names.
 * https://context7.com/openapi.json
 */
export type Context7Usage = {
  readonly plan?: string;
  readonly usageResetsAt?: string;
  readonly member?: { readonly requests?: number; readonly includedInPlan?: number };
};

export type Context7Allowance = {
  readonly limit: number;
  readonly used: number;
  /** The end of the monthly window, when the answer carries a readable date. */
  readonly windowEnd?: number;
  readonly plan?: string;
};

/** Parse one usage answer; undefined when it carries no usable counter. */
export function context7Allowance(
  payload: Context7Usage | null | undefined,
): Context7Allowance | undefined {
  const limit = payload?.member?.includedInPlan;
  const used = payload?.member?.requests;
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(used) || limit! <= 0 || used! < 0)
    return undefined;
  const windowEnd = Date.parse(payload?.usageResetsAt ?? '');
  return {
    limit: limit!,
    used: used!,
    ...(Number.isFinite(windowEnd) ? { windowEnd } : {}),
    ...(payload?.plan === undefined ? {} : { plan: payload.plan }),
  };
}
