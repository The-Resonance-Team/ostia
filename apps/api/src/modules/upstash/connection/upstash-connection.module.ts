import { Module } from '@nestjs/common';
import { UpstashConnectionController } from './upstash-connection.controller';
import { UpstashConnectionService } from './connection-service';
import { UpstashConnectionStore } from './connection-store';

/** The Upstash connection surface and the Account documents the products read. */
@Module({
  controllers: [UpstashConnectionController],
  providers: [UpstashConnectionService, UpstashConnectionStore],
  exports: [UpstashConnectionService, UpstashConnectionStore],
})
export class UpstashConnectionModule {}
