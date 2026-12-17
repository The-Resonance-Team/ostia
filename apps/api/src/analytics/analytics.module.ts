import { Module, type DynamicModule } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { ANALYTICS_PROVIDERS } from './analytics.tokens';
import { ControlReadModel } from './control-read-model';
import { AnalyticsReadModel, type ProviderDirectoryEntry } from './read-model';

export type AnalyticsModuleOptions = {
  readonly providers?: readonly ProviderDirectoryEntry[];
};

/**
 * The Analytics read model and its HTTP surface.
 *
 * The Provider directory is a value from the composition root, like the
 * Provider registrations themselves: this module never imports a Provider
 * module, and a deployment that narrows its directory narrows both reads.
 */
@Module({})
export class AnalyticsModule {
  static forRoot(options: AnalyticsModuleOptions = {}): DynamicModule {
    return {
      module: AnalyticsModule,
      controllers: [AnalyticsController],
      providers: [
        AnalyticsReadModel,
        ControlReadModel,
        { provide: ANALYTICS_PROVIDERS, useValue: options.providers ?? [] },
      ],
      exports: [AnalyticsReadModel, ControlReadModel],
    };
  }
}
