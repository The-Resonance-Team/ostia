import { Inject, Injectable } from '@nestjs/common';
import type { ProviderInventoryEntry, ProviderName } from '@ostia/contracts';
import type { Capability } from './capability';
import { PROVIDER_ACCESS, PROVIDER_REGISTRATIONS } from './provider.tokens';
import { NoProviderAccess, type ProviderAccess } from './provider-access';
import type { ProviderRegistration } from './provider-registration';
import { providerStatus, type ProviderState } from './provider-state';

/**
 * The Provider directory, read from the composition root's registrations.
 *
 * A Provider appears only when it is registered, so enabling or disabling one
 * is a composition change, not a runtime branch inside a module. Capabilities
 * are what the registration declares; `state` is the Credential layer's
 * answer judged by `providerStatus`.
 */
@Injectable()
export class ProviderRegistry {
  private readonly access: ProviderAccess;

  constructor(
    @Inject(PROVIDER_REGISTRATIONS) private readonly registrations: readonly ProviderRegistration[],
    @Inject(PROVIDER_ACCESS) access: ProviderAccess = new NoProviderAccess(),
  ) {
    this.access = access;
  }

  /** Every registered Provider, in registration order. */
  list(): ProviderInventoryEntry[] {
    return this.registrations.map((registration) => {
      const facts = this.access.facts(registration.name, registration.capabilities);
      const { state, detail } = providerStatus(registration, facts);
      return {
        name: registration.name,
        capabilities: registration.capabilities,
        configured: facts.configured,
        state,
        detail,
      };
    });
  }

  /** The `GET /providers` payload: name, capabilities, configured and state only. */
  inventory(): ProviderInventoryEntry[] {
    return this.list();
  }

  /** The Capabilities a Provider serves; empty when it is not registered. */
  capabilitiesOf(name: ProviderName): readonly Capability[] {
    return (
      this.registrations.find((registration) => registration.name === name)?.capabilities ?? []
    );
  }

  /** The state one Provider is in, or undefined when it is not registered. */
  stateOf(name: ProviderName): ProviderState | undefined {
    return this.list().find((entry) => entry.name === name)?.state;
  }
}
