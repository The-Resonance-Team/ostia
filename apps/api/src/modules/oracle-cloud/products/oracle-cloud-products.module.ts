import { Module } from '@nestjs/common';
import { OracleCloudConnectionModule } from '../connection/oracle-cloud-connection.module';
import { OracleCloudProductsController } from './oracle-cloud-products.controller';
import { OracleCloudInventoryService } from './inventory';
import { OracleCloudNotificationsService } from './notifications';
import { OracleCloudBackupService } from './backup-restore';

/** The Oracle Cloud product surface: inventory, backups and ONS publish. */
@Module({
  imports: [OracleCloudConnectionModule],
  controllers: [OracleCloudProductsController],
  providers: [
    OracleCloudInventoryService,
    OracleCloudNotificationsService,
    OracleCloudBackupService,
  ],
})
export class OracleCloudProductsModule {}
