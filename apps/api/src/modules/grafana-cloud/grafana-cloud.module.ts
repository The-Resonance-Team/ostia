import { Module } from '@nestjs/common';
import {
  GrafanaCloudConnectionController,
  GrafanaCloudProductsController,
} from './grafana-cloud.controller';
import { GrafanaCloudConnectionService } from './connection-service';
import { GrafanaCloudConnectionStore } from './connection-store';
import { GrafanaCloudActions } from './products/actions';
import { GrafanaCloudDetailService } from './products/detail';
import { GrafanaCloudInventoryService } from './products/inventory';

/**
 * The Grafana Cloud provider module: the Account connection surface and the
 * stack inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [GrafanaCloudConnectionController, GrafanaCloudProductsController],
  providers: [
    GrafanaCloudConnectionStore,
    {
      provide: GrafanaCloudConnectionService,
      useFactory: () => new GrafanaCloudConnectionService(),
    },
    { provide: GrafanaCloudInventoryService, useFactory: () => new GrafanaCloudInventoryService() },
    {
      provide: GrafanaCloudDetailService,
      useFactory: (inventory: GrafanaCloudInventoryService) =>
        new GrafanaCloudDetailService(inventory),
      inject: [GrafanaCloudInventoryService],
    },
    { provide: GrafanaCloudActions, useFactory: () => new GrafanaCloudActions() },
  ],
  exports: [
    GrafanaCloudConnectionService,
    GrafanaCloudConnectionStore,
    GrafanaCloudInventoryService,
    GrafanaCloudDetailService,
    GrafanaCloudActions,
  ],
})
export class GrafanaCloudModule {}
