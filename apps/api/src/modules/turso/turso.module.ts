import { Module } from '@nestjs/common';
import { TursoConnectionController } from './turso-connection.controller';
import { TursoProductsController } from './turso-products.controller';
import { TursoConnectionService } from './connection-service';
import { TursoConnectionStore } from './connection-store';
import { TursoActions } from './products/actions';
import { TursoDetailService } from './products/detail';
import { TursoInventoryService } from './products/inventory';

/**
 * The Turso provider module: the Account connection surface and the
 * organization database inventory, detail and action surfaces. The services'
 * constructor options are test seams, so factories keep Nest from resolving
 * them as dependencies.
 */
@Module({
  controllers: [TursoConnectionController, TursoProductsController],
  providers: [
    TursoConnectionStore,
    { provide: TursoConnectionService, useFactory: () => new TursoConnectionService() },
    { provide: TursoInventoryService, useFactory: () => new TursoInventoryService() },
    { provide: TursoDetailService, useFactory: () => new TursoDetailService() },
    { provide: TursoActions, useFactory: () => new TursoActions() },
  ],
  exports: [
    TursoConnectionService,
    TursoConnectionStore,
    TursoInventoryService,
    TursoDetailService,
    TursoActions,
  ],
})
export class TursoModule {}
