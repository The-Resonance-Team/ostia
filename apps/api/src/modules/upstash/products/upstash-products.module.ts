import { Module } from '@nestjs/common';
import { UpstashConnectionModule } from '../connection/upstash-connection.module';
import { UpstashProductsController } from './upstash-products.controller';
import { UpstashBandwidthService } from './bandwidth';
import { UpstashInventoryService } from './inventory';
import { UpstashRedisActions } from './redis-actions';

/** The Upstash product surface: inventory, bandwidth and Redis commands. */
@Module({
  imports: [UpstashConnectionModule],
  controllers: [UpstashProductsController],
  providers: [UpstashInventoryService, UpstashBandwidthService, UpstashRedisActions],
})
export class UpstashProductsModule {}
