import { Module } from '@nestjs/common';
import { AtlasConnectionController } from './mongodb-atlas-connection.controller';
import { AtlasProductsController } from './mongodb-atlas-products.controller';
import { AtlasConnectionService } from './connection-service';
import { AtlasConnectionStore } from './connection-store';
import { AtlasActions } from './products/actions';
import { AtlasDetailService } from './products/detail';
import { AtlasInventoryService } from './products/inventory';

/**
 * The MongoDB Atlas provider module: the Account connection surface and the
 * cluster inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [AtlasConnectionController, AtlasProductsController],
  providers: [
    AtlasConnectionStore,
    { provide: AtlasConnectionService, useFactory: () => new AtlasConnectionService() },
    { provide: AtlasInventoryService, useFactory: () => new AtlasInventoryService() },
    { provide: AtlasDetailService, useFactory: () => new AtlasDetailService() },
    { provide: AtlasActions, useFactory: () => new AtlasActions() },
  ],
  exports: [
    AtlasConnectionService,
    AtlasConnectionStore,
    AtlasInventoryService,
    AtlasDetailService,
    AtlasActions,
  ],
})
export class AtlasModule {}
