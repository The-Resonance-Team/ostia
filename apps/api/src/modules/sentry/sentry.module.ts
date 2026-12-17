import { Module } from '@nestjs/common';
import { SentryConnectionController, SentryProductsController } from './sentry.controller';
import { SentryConnectionService } from './connection-service';
import { SentryConnectionStore } from './connection-store';
import { SentryActions } from './products/actions';
import { SentryDetailService } from './products/detail';
import { SentryInventoryService } from './products/inventory';

/**
 * The Sentry provider module: the Account connection surface and the project
 * inventory, detail and action surfaces. The services' constructor options
 * are test seams, so factories keep Nest from resolving them as dependencies.
 */
@Module({
  controllers: [SentryConnectionController, SentryProductsController],
  providers: [
    SentryConnectionStore,
    { provide: SentryConnectionService, useFactory: () => new SentryConnectionService() },
    { provide: SentryInventoryService, useFactory: () => new SentryInventoryService() },
    {
      provide: SentryDetailService,
      useFactory: (inventory: SentryInventoryService) => new SentryDetailService(inventory),
      inject: [SentryInventoryService],
    },
    { provide: SentryActions, useFactory: () => new SentryActions() },
  ],
  exports: [
    SentryConnectionService,
    SentryConnectionStore,
    SentryInventoryService,
    SentryDetailService,
    SentryActions,
  ],
})
export class SentryModule {}
