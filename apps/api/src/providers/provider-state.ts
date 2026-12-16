import { PROVIDER_DIRECTORY_STATES, type ProviderDirectoryState } from '@ostia/contracts';
import type { ProviderFacts } from './provider-access';
import type { ProviderRegistration } from './provider-registration';

/**
 * How one Provider appears in the directory.
 *
 * The states are the directory contract: every Provider is in exactly one,
 * and each has a one-line reason. `config-only` means the deployment can
 * configure it but has no live adapter; `partial` means some declared
 * Capabilities are usable and some are not.
 */
export const PROVIDER_STATES = PROVIDER_DIRECTORY_STATES;

export type ProviderState = ProviderDirectoryState;

export type ProviderStatus = {
  readonly state: ProviderState;
  /** One line for the directory; never secret material. */
  readonly detail: string;
};

/** Judges one Provider from what it registered and what the Credential layer reports. */
export function providerStatus(
  registration: ProviderRegistration,
  facts: ProviderFacts,
): ProviderStatus {
  if (!registration.supported) {
    return { state: 'unsupported', detail: 'Not supported by this deployment' };
  }
  if (facts.rejected) {
    return { state: 'unauthorized', detail: 'The Provider rejected the stored credentials' };
  }
  const declared = registration.capabilities;
  const ready = declared.filter((capability) => facts.readyCapabilities.includes(capability));
  if (facts.configured && declared.length > 0 && ready.length === declared.length) {
    return { state: 'configured', detail: 'Every declared Capability is ready' };
  }
  if (facts.configured && ready.length > 0) {
    return {
      state: 'partial',
      detail: `${ready.length} of ${declared.length} Capabilities ready`,
    };
  }
  if (facts.configured || registration.mode === 'configuration') {
    return {
      state: 'config-only',
      detail: facts.configured
        ? 'Credentials stored; no live adapter registered yet'
        : 'Configuration only: no live adapter registered',
    };
  }
  return { state: 'empty', detail: 'No Account configured' };
}
