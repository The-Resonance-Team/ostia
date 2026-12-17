import { Module } from '@nestjs/common';
import { OracleCloudConnectionModule } from '../connection/oracle-cloud-connection.module';
import { OracleCloudProductsController } from './oracle-cloud-products.controller';
import { OracleCloudInventoryService } from './inventory';
import { OracleCloudNotificationsService } from './notifications';
import { OracleCloudBackupService } from './backup-restore';

/**
 * The Oracle Cloud product surface: inventory, backups and ONS publish.
 *
 * The services' constructor options are test seams, not injected
 * dependencies; factories keep Nest from trying to resolve the optional
 * objects.
 */
@Module({
  imports: [OracleCloudConnectionModule],
  controllers: [OracleCloudProductsController],
  providers: [
    { provide: OracleCloudInventoryService, useFactory: () => new OracleCloudInventoryService() },
    {
      provide: OracleCloudNotificationsService,
      useFactory: () => new OracleCloudNotificationsService(),
    },
    { provide: OracleCloudBackupService, useFactory: () => new OracleCloudBackupService() },
  ],
})
export class OracleCloudProductsModule {}
