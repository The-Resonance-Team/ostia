import { Module } from '@nestjs/common';
import { SupabaseConnectionController } from './supabase-connection.controller';
import { SupabaseProductsController } from './supabase-products.controller';
import { SupabaseConnectionService } from './connection-service';
import { SupabaseConnectionStore } from './connection-store';
import { SupabaseActions } from './products/actions';
import { SupabaseDetailService } from './products/detail';
import { SupabaseInventoryService } from './products/inventory';

/**
 * The Supabase provider module: the Account connection surface and the
 * project, storage and edge-function inventory, detail and action surfaces.
 * The services' constructor options are test seams, so factories keep Nest
 * from resolving them as dependencies.
 */
@Module({
  controllers: [SupabaseConnectionController, SupabaseProductsController],
  providers: [
    SupabaseConnectionStore,
    { provide: SupabaseConnectionService, useFactory: () => new SupabaseConnectionService() },
    { provide: SupabaseInventoryService, useFactory: () => new SupabaseInventoryService() },
    { provide: SupabaseDetailService, useFactory: () => new SupabaseDetailService() },
    { provide: SupabaseActions, useFactory: () => new SupabaseActions() },
  ],
  exports: [
    SupabaseConnectionService,
    SupabaseConnectionStore,
    SupabaseInventoryService,
    SupabaseDetailService,
    SupabaseActions,
  ],
})
export class SupabaseModule {}
