import { Module } from '@nestjs/common';
import { AwsConnectionController, AwsProductsController } from './aws.controller';
import { AwsConnectionService } from './connection-service';
import { AwsConnectionStore } from './connection-store';
import { AwsActions } from './products/actions';
import { AwsDetailService } from './products/detail';
import { AwsInventoryService } from './products/inventory';

/**
 * The AWS provider module: the Account connection surface and the Cloud
 * Control inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [AwsConnectionController, AwsProductsController],
  providers: [
    AwsConnectionStore,
    { provide: AwsConnectionService, useFactory: () => new AwsConnectionService() },
    { provide: AwsInventoryService, useFactory: () => new AwsInventoryService() },
    {
      provide: AwsDetailService,
      useFactory: (inventory: AwsInventoryService) => new AwsDetailService(inventory),
      inject: [AwsInventoryService],
    },
    { provide: AwsActions, useFactory: () => new AwsActions() },
  ],
  exports: [
    AwsConnectionService,
    AwsConnectionStore,
    AwsInventoryService,
    AwsDetailService,
    AwsActions,
  ],
})
export class AwsModule {}
