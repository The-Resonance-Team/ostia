import { Module } from '@nestjs/common';
import { UpstashConnectionModule } from '../connection/upstash-connection.module';
import { UpstashProductsController } from './upstash-products.controller';
import { UpstashBandwidthService } from './bandwidth';
import { UpstashInventoryService } from './inventory';
import { UpstashRedisActions } from './redis-actions';

/**
 * The Upstash product surface: inventory, bandwidth and Redis commands.
 * The services' constructor options are test seams, not injected
 * dependencies; factories keep Nest from trying to resolve them.
 */
@Module({
  imports: [UpstashConnectionModule],
  controllers: [UpstashProductsController],
  providers: [
    { provide: UpstashInventoryService, useFactory: () => new UpstashInventoryService() },
    { provide: UpstashBandwidthService, useFactory: () => new UpstashBandwidthService() },
    { provide: UpstashRedisActions, useFactory: () => new UpstashRedisActions() },
  ],
})
export class UpstashProductsModule {}
