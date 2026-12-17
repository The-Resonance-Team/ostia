import { Module } from '@nestjs/common';
import { OracleCloudConnectionController } from './oracle-cloud-connection.controller';
import { OracleCloudConnectionService } from './connection-service';
import { OracleCloudConnectionStore } from './connection-store';

/**
 * The Oracle Cloud connection surface: one controller over the connection
 * service, and the shared Account documents the product surfaces read.
 */
@Module({
  controllers: [OracleCloudConnectionController],
  providers: [
    {
      provide: OracleCloudConnectionService,
      useFactory: () => new OracleCloudConnectionService(),
    },
    OracleCloudConnectionStore,
  ],
  exports: [OracleCloudConnectionService, OracleCloudConnectionStore],
})
export class OracleCloudConnectionModule {}
