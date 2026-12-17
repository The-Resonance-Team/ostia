import { Module } from '@nestjs/common';
import { VercelConnectionController, VercelProductsController } from './vercel.controller';
import { VercelConnectionService } from './connection-service';
import { VercelConnectionStore } from './connection-store';
import { VercelActions } from './products/actions';
import { VercelDetailService } from './products/detail';
import { VercelInventoryService } from './products/inventory';

/**
 * The Vercel provider module: the Account connection surface and the
 * deployment inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [VercelConnectionController, VercelProductsController],
  providers: [
    VercelConnectionStore,
    { provide: VercelConnectionService, useFactory: () => new VercelConnectionService() },
    { provide: VercelInventoryService, useFactory: () => new VercelInventoryService() },
    {
      provide: VercelDetailService,
      useFactory: (inventory: VercelInventoryService) => new VercelDetailService(inventory),
      inject: [VercelInventoryService],
    },
    { provide: VercelActions, useFactory: () => new VercelActions() },
  ],
  exports: [
    VercelConnectionService,
    VercelConnectionStore,
    VercelInventoryService,
    VercelDetailService,
    VercelActions,
  ],
})
export class VercelModule {}
