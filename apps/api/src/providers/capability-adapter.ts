import type { AccountName } from '../credentials/credentials';
import type { Capability } from './capability';
import type { ProviderName } from './provider';

/**
 * What one Inventory depth found: the Provider's resources for one
 * Capability, and how much of the free allowance remains.
 *
 * `headroom` is a 0-100 percentage when the adapter can read the Provider's
 * usage API or the configured Quota limit; `'unknown'` when no source
 * answered - the router treats an unknown quota as exhausted (fail-closed,
 * ADR 0001).
 */
export type InventoryReport = ContractInventoryReport;

import type {
  ActInput as ContractActInput,
  ActResult as ContractActResult,
  InventoryReport as ContractInventoryReport,
  InventoryResource as ContractInventoryResource,
  ProvisionInput as ContractProvisionInput,
  ProvisionResult as ContractProvisionResult,
} from '@ostia/contracts';

/** One resource a Provider holds for a Capability (a database, a bucket, ...). */
export type InventoryResource = ContractInventoryResource;

/** One operation an Act depth executes, e.g. sending a notification. */
export type ActInput = ContractActInput;

/** What one Act depth produced. */
export type ActResult = ContractActResult;

/** One resource a Provision depth creates or destroys. */
export type ProvisionInput = ContractProvisionInput;

/** What one Provision depth produced. */
export type ProvisionResult = ContractProvisionResult;

/**
 * The per-Provider, per-Capability implementation (GLOSSARY: Capability
 * adapter), at one of three depths (ADR 0008):
 *
 * - `inventory()` is mandatory: list resources and report Quota headroom.
 * - `act()` executes one operation, such as sending a notification.
 * - `provision()` creates or destroys resources - real risk, so only the
 *   Capabilities that need it implement it.
 *
 * An adapter never reports a success it did not get: a Provider error
 * surfaces as-is, and missing Credentials throw a clear "unconfigured" error.
 */
export type CapabilityAdapter = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  readonly inventorySource?: 'remote' | 'configuration';
  readonly provisionKinds?: readonly { kind: string; inventoryKind: string }[];
  isConfigured?(account: AccountName): boolean;
  provisionConfigured?(account: AccountName): boolean;
  /** Mandatory depth: the Provider's resources and remaining headroom. */
  inventory(
    account?: AccountName,
    options?: { includeRegions?: boolean },
  ): Promise<InventoryReport>;
  /** A bounded authenticated read when a full inventory is expensive. */
  verifyAccess?(account: AccountName): Promise<void>;
  /** Optional Act depth: run one operation. */
  quotaCost?(input: ActInput): Record<string, number>;
  act?(input: ActInput, account?: AccountName): Promise<ActResult>;
  /** Optional Provision depth: create or destroy one resource. */
  provision?(input: ProvisionInput, account?: AccountName): Promise<ProvisionResult>;
};

/** The key one adapter registers under: `(provider, capability)`. */
export function capabilityAdapterKey(
  adapter: Pick<CapabilityAdapter, 'provider' | 'capability'>,
): string {
  return `${adapter.provider}:${adapter.capability}`;
}
