import { Module } from '@nestjs/common';
import { CloudflareConnectionController } from './cloudflare-connection.controller';
import { CloudflareConnectionService } from './connection-service';

/** The Cloudflare connection surface: one controller over the connection service. */
@Module({
  controllers: [CloudflareConnectionController],
  providers: [CloudflareConnectionService],
  exports: [CloudflareConnectionService],
})
export class CloudflareConnectionModule {}
