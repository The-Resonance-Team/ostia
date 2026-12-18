import { AwsCloudInventory, awsInventoryScopes } from '../capabilities/cloud-inventory/aws.adapter';
import { AzureInventory } from '../capabilities/cloud-inventory/azure.adapter';
import {
  GoogleCloudInventory,
  googleInventoryScopes,
} from '../capabilities/cloud-inventory/google.adapter';
import { createAiAdapters } from '../capabilities/ai';
import { createCacheAdapters } from '../capabilities/cache';
import { createComputeAdapters } from '../capabilities/compute';
import { createDatabaseAdapters } from '../capabilities/database';
import { createNetworkAdapters } from '../capabilities/network';
import { createMonitoringAdapters } from '../capabilities/monitoring';
import { createProvisionAdapters } from '../capabilities/provision';
import { createQueueAdapters } from '../capabilities/queue';
import { createSearchAdapters } from '../capabilities/search';
import { createStorageAdapters } from '../capabilities/storage';
import type { AccountName } from '../credentials/credentials';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import { credentialAdapter } from '../credentials/credential-capability.adapter';
import type { NotificationAdapter } from '../notifications/notification';
import { notificationCapabilityAdapter } from '../notifications/notification-capability.adapter';
import type { Capability } from './capability';
import type { CapabilityAdapter } from './capability-adapter';
import type { ProviderName } from './provider';
import { PROVIDERS } from './provider-catalog';

/**
 * Every Capability adapter this API registers.
 *
 * One Inventory-only adapter per Provider and declared Capability (backed by
 * the Credential adapters), then the notification adapters add their Act depth
 * on top of the same (provider, notifications) pair - a duplicate registration
 * is a boot error, so the notification adapter must replace, not add to, the
 * credential one for its pair.
 */
export function capabilityAdapters(
  credentials: CredentialAdapters,
  notifications: readonly NotificationAdapter[],
): CapabilityAdapter[] {
  const notificationAdapters = notifications.map(notificationCapabilityAdapter);
  const resolve = (provider: ProviderName) => ({
    get: (capability: Capability, account?: AccountName) =>
      credentials.get(provider, capability, account),
  });
  const inventoryAdapters = [
    ...awsInventoryScopes.map(
      (scope) => new AwsCloudInventory(scope, { credentials: resolve('aws') }),
    ),
    new AzureInventory('compute', { credentials: resolve('azure') }),
    new AzureInventory('ai', { credentials: resolve('azure') }),
    ...googleInventoryScopes.map(
      (scope) => new GoogleCloudInventory(scope, { credentials: resolve('google-cloud') }),
    ),
    ...createDatabaseAdapters(resolve),
    ...createStorageAdapters(resolve),
    ...createCacheAdapters(resolve),
    ...createQueueAdapters(resolve),
    ...createMonitoringAdapters(resolve),
    ...createAiAdapters(resolve),
    ...createSearchAdapters(resolve),
    ...createComputeAdapters(resolve),
    ...createNetworkAdapters(resolve),
  ];
  // The registry allows one adapter per (provider, capability): a provision
  // adapter merges its depth into the inventory adapter for the same pair.
  const platformAdapters = withProvisionDepths(inventoryAdapters, createProvisionAdapters(resolve));
  const specificKeys = new Set(
    [...notificationAdapters, ...platformAdapters].map(
      ({ provider, capability }) => `${provider}:${capability}`,
    ),
  );
  const credentialAdapters = PROVIDERS.flatMap(({ name, capabilities }) =>
    capabilities
      .filter((capability) => !specificKeys.has(`${name}:${capability}`))
      .map((capability) => credentialAdapter(credentials, name, capability)),
  );
  return [...credentialAdapters, ...notificationAdapters, ...platformAdapters].map((adapter) => ({
    provider: adapter.provider,
    capability: adapter.capability,
    inventorySource: adapter.inventorySource ?? 'remote',
    inventory: (account, options) => adapter.inventory(account, options),
    ...(adapter.verifyAccess ? { verifyAccess: adapter.verifyAccess.bind(adapter) } : {}),
    isConfigured: (account) =>
      adapter.isConfigured?.(account) ??
      credentials.isConfigured(adapter.provider, adapter.capability, account),
    ...(adapter.act ? { act: adapter.act.bind(adapter) } : {}),
    ...(adapter.quotaCost ? { quotaCost: adapter.quotaCost.bind(adapter) } : {}),
    ...(adapter.provision ? { provision: adapter.provision.bind(adapter) } : {}),
    ...(adapter.provisionConfigured
      ? { provisionConfigured: adapter.provisionConfigured.bind(adapter) }
      : {}),
    ...(adapter.provisionKinds ? { provisionKinds: adapter.provisionKinds } : {}),
  }));
}

/**
 * Merge each provision adapter's depth into the adapter for the same
 * (provider, capability), keeping the inventory depth; a provision adapter
 * with no inventory sibling is added as-is.
 */
function withProvisionDepths(
  adapters: readonly CapabilityAdapter[],
  provisions: readonly CapabilityAdapter[],
): CapabilityAdapter[] {
  const merged = new Map(
    adapters.map((adapter) => [`${adapter.provider}:${adapter.capability}`, adapter]),
  );
  const provisioned = new Set<string>();
  for (const provision of provisions) {
    const key = `${provision.provider}:${provision.capability}`;
    const inventory = merged.get(key);
    if (inventory === undefined) {
      merged.set(key, provision);
      continue;
    }
    if (provisioned.has(key)) {
      throw new Error(`A Provision adapter is already registered for "${key}"`);
    }
    // Delegate explicitly: spreading a class instance would drop the
    // prototype methods (inventory, act) and keep only its own fields.
    merged.set(key, {
      provider: inventory.provider,
      capability: inventory.capability,
      inventorySource: inventory.inventorySource,
      inventory: inventory.inventory.bind(inventory),
      ...(inventory.isConfigured ? { isConfigured: inventory.isConfigured.bind(inventory) } : {}),
      ...(inventory.verifyAccess ? { verifyAccess: inventory.verifyAccess.bind(inventory) } : {}),
      ...(provision.provisionConfigured
        ? { provisionConfigured: provision.provisionConfigured.bind(provision) }
        : {}),
      ...(inventory.act ? { act: inventory.act.bind(inventory) } : {}),
      ...(inventory.quotaCost ? { quotaCost: inventory.quotaCost.bind(inventory) } : {}),
      provision: provision.provision!.bind(provision),
      provisionKinds: provision.provisionKinds,
    });
    provisioned.add(key);
  }
  return [...merged.values()];
}
