import { Module, type DynamicModule } from '@nestjs/common';
import { NoProviderAccess, type ProviderAccess } from './provider-access';
import { ProviderRegistry } from './provider-registry';
import type { ProviderRegistration } from './provider-registration';
import { PROVIDER_ACCESS, PROVIDER_REGISTRATIONS } from './provider.tokens';
import { ProvidersController } from './providers.controller';
import { enabledProviderRegistrations } from './registered-providers';

export type ProvidersModuleOptions = {
  readonly registrations?: readonly ProviderRegistration[];
  readonly access?: ProviderAccess;
};

/**
 * The Provider composition root.
 *
 * Registrations are passed in explicitly; each Provider's public NestJS
 * modules are imported here and nowhere else. The directory and the
 * Capability lookups read the same registrations, so a Provider that is not
 * registered does not exist for the API.
 */
@Module({})
export class ProvidersModule {
  static forRoot(options: ProvidersModuleOptions = {}): DynamicModule {
    const registrations = options.registrations ?? enabledProviderRegistrations();
    return {
      module: ProvidersModule,
      imports: registrations.flatMap((registration) => [...registration.modules]),
      controllers: [ProvidersController],
      providers: [
        { provide: PROVIDER_REGISTRATIONS, useValue: registrations },
        { provide: PROVIDER_ACCESS, useValue: options.access ?? new NoProviderAccess() },
        ProviderRegistry,
      ],
      exports: [ProviderRegistry],
    };
  }
}
