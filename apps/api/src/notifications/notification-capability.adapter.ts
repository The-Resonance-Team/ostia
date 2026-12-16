import type { CapabilityAdapter } from '../providers/capability-adapter';
import type { NotificationAdapter } from './notification';

/**
 * The Act depth for a notification adapter.
 *
 * Wraps the existing NotificationAdapter - it does not replace it - so the
 * router keeps sending through the same code while the Capability registry
 * sees (provider, notifications) with act() implemented. Inventory is the
 * adapter's configuration state with unknown headroom (the Quota tracker owns
 * the number).
 */
export function notificationCapabilityAdapter(adapter: NotificationAdapter): CapabilityAdapter {
  return {
    provider: adapter.provider,
    capability: adapter.capability,
    inventorySource: adapter.inventory ? 'remote' : 'configuration',
    isConfigured: (account) => adapter.isConfigured(account),
    async inventory(account) {
      if (adapter.inventory) return adapter.inventory(account);
      return {
        resources: adapter.isConfigured(account)
          ? [{ id: `${adapter.provider}-notifications`, kind: 'notification-channel' }]
          : [],
        headroom: 'unknown',
      };
    },
    async act(input, account) {
      const message = input.message;
      if (typeof message !== 'string' || message.trim() === '') {
        throw new Error('notifications act() needs a non-empty message');
      }
      const { delivery } = await adapter.send({ message }, account);
      return { delivery };
    },
  };
}
