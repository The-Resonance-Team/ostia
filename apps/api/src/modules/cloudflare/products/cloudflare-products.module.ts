import { Module } from '@nestjs/common';
import { SqlDatabase } from '../../../platform/database';
import { CloudflareConnectionModule } from '../connection/cloudflare-connection.module';
import { CloudflareErrorFilter } from './cloudflare-error.filter';
import { CloudflareProductAccess } from './product-access';
import { CloudflareProductActions } from './product-actions';
import { CloudflareProductDetails } from './product-detail';
import { CloudflareProductsController } from './cloudflare-products.controller';
import { CloudflareProductsHttp } from './product-http';
import { CloudflareInventoryService } from './product-inventory';
import { R2Access } from './r2-access';
import { R2BucketRuns } from './r2-runs';
import { R2ProductCatalog } from './r2-catalog';
import { R2_KEY_STORE, PostgresR2KeyStore } from './r2-key-store';
import { R2_RUN_STORE, PostgresR2RunStore } from './r2-run-store';

/**
 * The Cloudflare product surface.
 *
 * It depends on the connection module for the stored token/account document;
 * the stores are PostgreSQL-backed and injected by token so a test can swap
 * them for in-memory ones without booting a database.
 */
@Module({
  imports: [CloudflareConnectionModule],
  controllers: [CloudflareProductsController],
  providers: [
    CloudflareProductAccess,
    // Its options are test seams, not injected dependencies: a factory keeps
    // Nest from trying to resolve the optional constructor object.
    { provide: CloudflareProductsHttp, useFactory: () => new CloudflareProductsHttp() },
    CloudflareInventoryService,
    CloudflareProductDetails,
    CloudflareProductActions,
    R2Access,
    R2BucketRuns,
    R2ProductCatalog,
    CloudflareErrorFilter,
    {
      provide: R2_KEY_STORE,
      useFactory: (db: SqlDatabase) => new PostgresR2KeyStore(db),
      inject: [SqlDatabase],
    },
    {
      provide: R2_RUN_STORE,
      useFactory: (db: SqlDatabase) => new PostgresR2RunStore(db),
      inject: [SqlDatabase],
    },
  ],
})
export class CloudflareProductsModule {}
