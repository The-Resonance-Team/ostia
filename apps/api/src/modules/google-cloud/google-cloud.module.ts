import { Module } from '@nestjs/common';
import {
  GoogleCloudConnectionController,
  GoogleCloudProductsController,
} from './google-cloud.controller';
import { GoogleCloudConnectionService } from './connection-service';
import { GoogleCloudConnectionStore } from './connection-store';
import { GoogleCloudActions } from './products/actions';
import { GoogleCloudDetailService } from './products/detail';
import { GoogleCloudInventoryService } from './products/inventory';

/**
 * The Google Cloud provider module: the Account connection surface and the
 * Cloud Asset inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [GoogleCloudConnectionController, GoogleCloudProductsController],
  providers: [
    GoogleCloudConnectionStore,
    {
      provide: GoogleCloudConnectionService,
      useFactory: () => new GoogleCloudConnectionService(),
    },
    {
      provide: GoogleCloudInventoryService,
      useFactory: () => new GoogleCloudInventoryService(),
    },
    {
      provide: GoogleCloudDetailService,
      useFactory: (inventory: GoogleCloudInventoryService) =>
        new GoogleCloudDetailService(inventory),
      inject: [GoogleCloudInventoryService],
    },
    { provide: GoogleCloudActions, useFactory: () => new GoogleCloudActions() },
  ],
  exports: [
    GoogleCloudConnectionService,
    GoogleCloudConnectionStore,
    GoogleCloudInventoryService,
    GoogleCloudDetailService,
    GoogleCloudActions,
  ],
})
export class GoogleCloudModule {}
