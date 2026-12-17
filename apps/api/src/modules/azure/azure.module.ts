import { Module } from '@nestjs/common';
import { AzureConnectionController, AzureProductsController } from './azure.controller';
import { AzureConnectionService } from './connection-service';
import { AzureConnectionStore } from './connection-store';
import { AzureActions } from './products/actions';
import { AzureDetailService } from './products/detail';
import { AzureInventoryService } from './products/inventory';

/**
 * The Azure provider module: the Account connection surface and the ARM
 * inventory, detail and action surfaces. The services' constructor options are
 * test seams, so factories keep Nest from resolving them as dependencies.
 */
@Module({
  controllers: [AzureConnectionController, AzureProductsController],
  providers: [
    AzureConnectionStore,
    { provide: AzureConnectionService, useFactory: () => new AzureConnectionService() },
    { provide: AzureInventoryService, useFactory: () => new AzureInventoryService() },
    {
      provide: AzureDetailService,
      useFactory: (inventory: AzureInventoryService) => new AzureDetailService(inventory),
      inject: [AzureInventoryService],
    },
    { provide: AzureActions, useFactory: () => new AzureActions() },
  ],
  exports: [
    AzureConnectionService,
    AzureConnectionStore,
    AzureInventoryService,
    AzureDetailService,
    AzureActions,
  ],
})
export class AzureModule {}
