import type { Capability, ProviderName, QuotaWindow } from '@ostia/contracts';

/** How long one measurement stays usable without a new Provider answer. */
export const ALLOWANCE_STALE_AFTER_MS = 30 * 60_000;

/** One measured metric of a Provider allowance, in its own unit and window. */
export type AllowanceMetric = {
  metric: string;
  unit: string;
  limit: number;
  used: number;
  window: QuotaWindow;
};

/** What one Provider usage call proved: the numbers, their source and when they expire. */
export type CollectedAllowance = {
  source: string;
  cutoff: number;
  includesAcceptedThrough?: number;
  expiresAt: number;
  metrics: readonly AllowanceMetric[];
};

/**
 * One Provider's allowance measurement.
 *
 * A collector owns the Credential field it reads and the call that measures
 * one Quota scope. It returns undefined when the answer does not verify the
 * free allowance (an unknown plan, a different metric, a stale window); it
 * throws when the Provider call itself fails.
 */
export type ProviderCollector = {
  provider: ProviderName;
  capability: Capability;
  /** The Credential fields this measurement reads; all must be present. */
  fields: readonly string[];
  /**
   * Alternative layouts of the same Credential: a target matches when one set
   * is fully present. `fields` is always the first layout; a later set wins
   * nothing over it.
   */
  fieldSets?: readonly (readonly string[])[];
  collect: (
    credentials: Readonly<Record<string, string>>,
    cutoff: number,
  ) => Promise<CollectedAllowance | undefined>;
};
