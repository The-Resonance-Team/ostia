import { Module } from '@nestjs/common';
import { CredentialStore } from '../../platform/credentials/credential-store';
import { SqlDatabase } from '../../platform/database';
import { QuotaAdmission } from '../../platform/quota/quota-admission';
import type { ProviderCollector } from './allowance';
import { CollectorRegistry } from './collector-registry';
import { CollectorScheduler } from './collector-scheduler';
import { CollectorsModule } from './collectors.module';
import { WorkspaceCollector } from './workspace-collector';

/**
 * The first slice of Provider quota collection: Context7 requests, Resend
 * transactional email and Firecrawl Search credits (docs/architecture/flows.md).
 * Another measured Provider joins by adding its pair here.
 */
export const COLLECTED_PAIRS = [
  ['context7', 'ai'],
  ['firecrawl', 'search'],
  ['resend', 'notifications'],
  ['upstash', 'cache'],
] as const;

/** Whether this process runs the background writer. Off unless asked for. */
export function collectorEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const on = env.OSTIA_COLLECTOR === '1' || env.OSTIA_COLLECTOR === 'true';
  if (on && !env.DATABASE_URL?.trim())
    throw new Error('OSTIA_COLLECTOR is on but DATABASE_URL is not set.');
  return on;
}

/** The registered collectors of the first slice; a pair with no collector is a boot error. */
export function collectedCollectors(registry: CollectorRegistry): ProviderCollector[] {
  return COLLECTED_PAIRS.map(([provider, capability]) => {
    const collector = registry.find(provider, capability);
    if (!collector)
      throw new Error(`No quota collector is registered for ${provider}:${capability}`);
    return collector;
  });
}

/**
 * The multi-Workspace quota collector and its scheduler.
 *
 * Importing the module is free: the scheduler starts a timer only when
 * `OSTIA_COLLECTOR=1`, so tests and local runs never measure in the background.
 * With several replicas set, every one competes for the writer lock and only
 * one measures.
 */
@Module({
  imports: [CollectorsModule],
  providers: [
    {
      provide: WorkspaceCollector,
      useFactory: (
        db: SqlDatabase,
        credentials: CredentialStore,
        quota: QuotaAdmission,
        registry: CollectorRegistry,
      ) =>
        new WorkspaceCollector({
          db,
          credentials,
          quota,
          collectors: collectedCollectors(registry),
        }),
      inject: [SqlDatabase, CredentialStore, QuotaAdmission, CollectorRegistry],
    },
    {
      provide: CollectorScheduler,
      useFactory: (db: SqlDatabase, collector: WorkspaceCollector) =>
        new CollectorScheduler(db, collector, { enabled: collectorEnabled() }),
      inject: [SqlDatabase, WorkspaceCollector],
    },
  ],
  exports: [WorkspaceCollector, CollectorScheduler],
})
export class WorkspaceCollectorModule {}
