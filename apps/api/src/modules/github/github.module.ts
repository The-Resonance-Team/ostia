import { Module } from '@nestjs/common';
import { GithubConnectionController, GithubProductsController } from './github.controller';
import { GithubConnectionService } from './connection-service';
import { GithubConnectionStore } from './connection-store';
import { GithubActions } from './products/actions';
import { GithubDetailService } from './products/detail';
import { GithubInventoryService } from './products/inventory';

/**
 * The GitHub provider module: the Account connection surface and the Actions
 * workflow inventory, detail and action surfaces. The services' constructor
 * options are test seams, so factories keep Nest from resolving them as
 * dependencies.
 */
@Module({
  controllers: [GithubConnectionController, GithubProductsController],
  providers: [
    GithubConnectionStore,
    { provide: GithubConnectionService, useFactory: () => new GithubConnectionService() },
    { provide: GithubInventoryService, useFactory: () => new GithubInventoryService() },
    {
      provide: GithubDetailService,
      useFactory: (inventory: GithubInventoryService) => new GithubDetailService(inventory),
      inject: [GithubInventoryService],
    },
    { provide: GithubActions, useFactory: () => new GithubActions() },
  ],
  exports: [
    GithubConnectionService,
    GithubConnectionStore,
    GithubInventoryService,
    GithubDetailService,
    GithubActions,
  ],
})
export class GithubModule {}
