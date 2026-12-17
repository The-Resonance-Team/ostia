import { Module } from '@nestjs/common';
import { FirecrawlSearch } from './products/search';

/**
 * The Firecrawl provider module: the search operation contract and the
 * conservative pool policy. Services take their fetch and credentials per
 * call, so factories keep Nest from resolving test seams as dependencies.
 */
@Module({
  providers: [{ provide: FirecrawlSearch, useFactory: () => new FirecrawlSearch() }],
  exports: [FirecrawlSearch],
})
export class FirecrawlModule {}
