import { Module } from '@nestjs/common';
import { Context7Documentation } from './products/documentation';
import { Context7Ledgers } from './products/ledger';

/**
 * The Context7 provider module: the documentation operation contract and the
 * teamspace-scoped ledger. Services take their fetch per call, so factories
 * keep Nest from resolving test seams as dependencies.
 */
@Module({
  providers: [
    { provide: Context7Documentation, useFactory: () => new Context7Documentation() },
    Context7Ledgers,
  ],
  exports: [Context7Documentation, Context7Ledgers],
})
export class Context7Module {}
