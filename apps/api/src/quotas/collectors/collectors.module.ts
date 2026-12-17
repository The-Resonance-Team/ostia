import { Module } from '@nestjs/common';
import { CollectorRegistry } from './collector-registry';

/** The quota collector registry: the one place a Provider measurement registers. */
@Module({
  providers: [CollectorRegistry],
  exports: [CollectorRegistry],
})
export class CollectorsModule {}
