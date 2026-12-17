import { Module } from '@nestjs/common';
import { NeonConnectionController } from './neon-connection.controller';
import { NeonProductsController } from './neon-products.controller';
import { NeonConnectionService } from './connection-service';
import { NeonConnectionStore } from './connection-store';
import { NeonActions } from './products/actions';
import { NeonDetailService } from './products/detail';
import { NeonInventoryService } from './products/inventory';

/**
 * The Neon provider module: the Account connection surface and the project
 * inventory, detail and action surfaces. The services' constructor options
 * are test seams, so factories keep Nest from resolving them as dependencies.
 */
@Module({
  controllers: [NeonConnectionController, NeonProductsController],
  providers: [
    NeonConnectionStore,
    { provide: NeonConnectionService, useFactory: () => new NeonConnectionService() },
    { provide: NeonInventoryService, useFactory: () => new NeonInventoryService() },
    { provide: NeonDetailService, useFactory: () => new NeonDetailService() },
    { provide: NeonActions, useFactory: () => new NeonActions() },
  ],
  exports: [
    NeonConnectionService,
    NeonConnectionStore,
    NeonInventoryService,
    NeonDetailService,
    NeonActions,
  ],
})
export class NeonModule {}
