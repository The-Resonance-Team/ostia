import type { Capability } from '../providers/capability';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../providers/capability-adapter';
import type { ProviderName } from '../providers/provider';
import type { CredentialAdapters } from './credential-adapters';

/**
 * The Inventory depth for any Provider and Capability backed by Credentials.
 *
 * Credentials are the only resource this adapter can see without a
 * Provider-specific API call, so it lists them by field name (never value)
 * and reports headroom as unknown: the Quota tracker owns the real number.
 * It keeps every Provider registered with its Capabilities even when no
 * richer adapter exists yet (ADR 0008, wave one).
 */
export function credentialAdapter(
  credentials: CredentialAdapters,
  provider: ProviderName,
  capability: Capability,
): CapabilityAdapter {
  return {
    provider,
    capability,
    inventorySource: 'configuration',
    async inventory(): Promise<InventoryReport> {
      const adapter = credentials.find(provider);
      const features = adapter?.features ?? [];
      const resources: InventoryResource[] = features.includes(capability)
        ? [
            {
              id: `${provider}-${capability}-credentials`,
              kind: 'credentials',
              name: 'Credential adapter',
            },
          ]
        : [];
      return { resources, headroom: 'unknown' };
    },
  };
}
