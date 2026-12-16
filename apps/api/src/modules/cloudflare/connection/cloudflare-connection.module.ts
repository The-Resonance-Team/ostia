import { Module } from '@nestjs/common';
import { CloudflareConnectionController } from './cloudflare-connection.controller';
import { CloudflareConnectionService } from './connection-service';
import { CloudflareConnectionStore } from './connection-store';

/**
 * The Cloudflare connection surface: one controller over the connection
 * service, and the shared connection document other Cloudflare modules read.
 */
@Module({
  controllers: [CloudflareConnectionController],
  providers: [CloudflareConnectionService, CloudflareConnectionStore],
  exports: [CloudflareConnectionService, CloudflareConnectionStore],
})
export class CloudflareConnectionModule {}
