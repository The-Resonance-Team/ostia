import { CAPABILITIES, type Capability } from '@ostia/contracts';

/**
 * A feature the control center offers to callers, grouped by feature.
 *
 * The Capability set is the stable public vocabulary (ADR 0008): renaming one
 * touches credential grouping, routing, quotas and the UI. Credential adapters
 * are grouped by Capability: one adapter yields the Credentials for one
 * Provider, one Capability at a time.
 */
export { CAPABILITIES };
export type { Capability };

/** Whether a wire value names a known Capability. */
export function isCapability(value: string): value is Capability {
  return (CAPABILITIES as readonly string[]).includes(value);
}
