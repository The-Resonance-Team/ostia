import type { DynamicModule, Type } from '@nestjs/common';
import type { Capability } from './capability';
import type { ProviderName } from '@ostia/contracts';
import { PROVIDERS } from './provider-catalog';

/**
 * One Provider's contribution to the composition root.
 *
 * A registration is data: the Provider's name, the Capabilities it declares,
 * whether this deployment supports it, how it can be served today, and the
 * NestJS modules it brings. `ProvidersModule.forRoot` imports those modules
 * and the directory reads this list - there is no self-registering global.
 */
export type ProviderRegistration = {
  readonly name: ProviderName;
  /** Declared Capabilities; defaults to the catalog entry for the Provider. */
  readonly capabilities: readonly Capability[];
  /** `live`: adapters exist; `configuration`: only configuration surfaces. */
  readonly mode: 'live' | 'configuration';
  /** False when the deployment does not serve this Provider at all. */
  readonly supported: boolean;
  /** The Provider's public NestJS modules, imported by the composition root. */
  readonly modules: readonly (Type<unknown> | DynamicModule)[];
};

export type ProviderRegistrationInput = {
  readonly name: ProviderName;
  readonly capabilities?: readonly Capability[];
  readonly mode?: 'live' | 'configuration';
  readonly supported?: boolean;
  readonly modules?: readonly (Type<unknown> | DynamicModule)[];
};

/** Declares one Provider for the composition root, defaulting to its catalog entry. */
export function defineProvider(input: ProviderRegistrationInput): ProviderRegistration {
  const declared = PROVIDERS.find(({ name }) => name === input.name);
  if (declared === undefined) throw new Error(`Unknown Provider "${input.name}"`);
  return Object.freeze({
    name: input.name,
    capabilities: input.capabilities ?? declared.capabilities,
    mode: input.mode ?? 'configuration',
    supported: input.supported ?? true,
    modules: input.modules ?? [],
  });
}
