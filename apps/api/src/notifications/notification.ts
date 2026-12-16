import type { InventoryReport } from '../providers/capability-adapter';
import type { AccountName } from '../credentials/credentials';
import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';

/** One notification to send through a Provider. */
export type Notification = {
  readonly message: string;
  readonly oracleTopicId?: string;
};

/** What sending through a Provider produced. */
export type DeliveryResult = {
  /** The Provider's own id for the sent notification, when it returns one. */
  readonly delivery: string;
};

/**
 * A Provider adapter for the notifications Capability.
 *
 * An adapter sends through the Provider's real API when its Credentials
 * exist and throws a clear "unconfigured" error otherwise - it never reports
 * a success it did not get. A Provider error surfaces as-is so the router can
 * tell a quota failure from any other one.
 */
export type NotificationAdapter = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  /** Whether the Credentials this adapter needs are present for an Account. */
  isConfigured(account?: AccountName): boolean;
  inventory?(account?: AccountName): Promise<InventoryReport>;
  send(notification: Notification, account?: AccountName): Promise<DeliveryResult>;
};
