import { Module } from '@nestjs/common';
import { UpstashConnectionController } from './upstash-connection.controller';
import { UpstashConnectionService } from './connection-service';
import { UpstashConnectionStore } from './connection-store';

/**
 * The Upstash connection surface and the Account documents the product
 * surfaces read. The service options are test seams, so a factory supplies
 * the production instance.
 */
@Module({
  controllers: [UpstashConnectionController],
  providers: [
    { provide: UpstashConnectionService, useFactory: () => new UpstashConnectionService() },
    UpstashConnectionStore,
  ],
  exports: [UpstashConnectionService, UpstashConnectionStore],
})
export class UpstashConnectionModule {}
