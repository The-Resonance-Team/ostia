import { randomUUID } from 'node:crypto';
import type { Capability, ProviderName } from '@ostia/contracts';
import type { SqlDatabase } from '../../platform/database';
import type { CredentialStore } from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import type { QuotaAdmission } from '../../platform/quota/quota-admission';
import type { ProviderCollector } from './allowance';
import {
  allowanceSnapshots,
  collectionTargets,
  type CollectionTarget,
} from './allowance-snapshots';

/** How long a collector run stays on record; the report reads only the recent ones. */
export const COLLECTOR_RUN_RETENTION_DAYS = 14;
/** How long a superseded Provider quota snapshot is kept as history. */
export const QUOTA_SNAPSHOT_RETENTION_DAYS = 90;

/** The actor a failed Credential read is audited under. */
const COLLECTOR_ACTOR: AuditActor = { kind: 'system', id: 'quota-collector' };

/** A failure whose message is already safe to store and show. */
class CollectorFailure extends Error {}

/**
 * The only text a failed run stores.
 *
 * A run's error is shown on the Analytics page and carried in the account
 * export, so it is chosen from a fixed set of phrases: nothing the Provider
 * said, and nothing a library put in a message, is ever copied into it.
 */
export function collectorFailure(error: unknown): string {
  if (error instanceof CollectorFailure) return error.message;
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && Number.isInteger(status)) {
    if (status === 401 || status === 403)
      return `The Provider rejected the Credential (HTTP ${status}).`;
    if (status === 429) return 'The Provider rate-limited the usage call (HTTP 429).';
    return `The Provider usage call failed (HTTP ${status}).`;
  }
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return 'The Provider usage call timed out.';
  return 'The Provider usage call could not be completed.';
}

/** What one attempt on one Account did. */
export type CollectorRunResult = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  readonly account: string;
  readonly status: 'succeeded' | 'failed';
  /** Snapshots stored by this attempt. */
  readonly snapshots: number;
  readonly error: string | null;
};

export type WorkspaceCollectorDeps = {
  readonly db: SqlDatabase;
  readonly credentials: CredentialStore;
  readonly quota: QuotaAdmission;
  readonly collectors: readonly ProviderCollector[];
  /** Injectable clock for tests. */
  readonly now?: () => number;
};

/**
 * Measures one Workspace's Provider allowances and records the evidence.
 *
 * For each collector it knows and each Account of that Provider with all of
 * the collector's Credential fields, it opens the Credential under the
 * Workspace's own key, asks the Provider for usage, stores the verified answer
 * as quota snapshots and writes one `collector_runs` row for the attempt.
 * One Account failing never stops the next: a run is a row, not an exception.
 */
export class WorkspaceCollector {
  private readonly now: () => number;

  constructor(private readonly deps: WorkspaceCollectorDeps) {
    this.now = deps.now ?? Date.now;
  }

  async collect(workspaceId: string): Promise<CollectorRunResult[]> {
    const metadata = await this.deps.credentials.list(workspaceId);
    const targets = collectionTargets(workspaceId, metadata, this.deps.collectors);
    const results: CollectorRunResult[] = [];
    for (const target of targets) results.push(await this.collectOne(workspaceId, target));
    await this.prune(workspaceId);
    return results;
  }

  private async collectOne(
    workspaceId: string,
    target: CollectionTarget,
  ): Promise<CollectorRunResult> {
    const { collector, account } = target;
    const startedAt = this.now();
    let snapshots = 0;
    let error: string | null = null;
    try {
      const credentials = await this.open(target);
      const allowance = await collector.collect(credentials, startedAt);
      if (!allowance)
        throw new CollectorFailure('The Provider answer did not verify the free allowance.');
      for (const snapshot of allowanceSnapshots(
        workspaceId,
        { provider: collector.provider, capability: collector.capability, account },
        allowance,
      )) {
        await this.deps.quota.recordSnapshot(snapshot);
        snapshots += 1;
      }
    } catch (caught) {
      error = collectorFailure(caught);
    }
    const result: CollectorRunResult = {
      provider: collector.provider,
      capability: collector.capability,
      account,
      status: error === null ? 'succeeded' : 'failed',
      snapshots,
      error,
    };
    await this.record(workspaceId, result, startedAt, Math.max(this.now(), startedAt));
    return result;
  }

  /** The Credential values of one target, opened one field at a time. */
  private async open(target: CollectionTarget): Promise<Record<string, string>> {
    const values: Record<string, string> = {};
    for (const [field, address] of Object.entries(target.addresses)) {
      let value: string | undefined;
      try {
        value = await this.deps.credentials.read(address, COLLECTOR_ACTOR);
      } catch {
        throw new CollectorFailure('The stored Credential could not be opened.');
      }
      // Deleted between listing and reading: the Account is no longer configured.
      if (value === undefined || value === '')
        throw new CollectorFailure('The stored Credential is no longer there.');
      values[field] = value;
    }
    return values;
  }

  private async record(
    workspaceId: string,
    result: CollectorRunResult,
    startedAt: number,
    finishedAt: number,
  ): Promise<void> {
    await this.deps.db.withWorkspace(workspaceId, async (db) => {
      await db.query(
        `INSERT INTO collector_runs
           (id, workspace_id, provider, capability, account, status, started_at, finished_at, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          randomUUID(),
          workspaceId,
          result.provider,
          result.capability,
          result.account,
          result.status,
          new Date(startedAt).toISOString(),
          new Date(finishedAt).toISOString(),
          result.error,
        ],
      );
    });
  }

  /** Drops history past its retention window so neither table grows without bound. */
  private async prune(workspaceId: string): Promise<void> {
    const now = this.now();
    const runsBefore = new Date(now - COLLECTOR_RUN_RETENTION_DAYS * 86_400_000).toISOString();
    const snapshotsBefore = new Date(
      now - QUOTA_SNAPSHOT_RETENTION_DAYS * 86_400_000,
    ).toISOString();
    await this.deps.db.withWorkspace(workspaceId, async (db) => {
      await db.query('DELETE FROM collector_runs WHERE workspace_id = $1 AND started_at < $2', [
        workspaceId,
        runsBefore,
      ]);
      // Only superseded evidence goes: the newest snapshot of each scope, metric
      // and window stays however old it is, so the report shows "stale" rather
      // than "unknown". A snapshot a counter, ledger entry or admission decision
      // points at stays too: those rows hold a foreign key to it.
      await db.query(
        `DELETE FROM quota_snapshots s
          WHERE s.workspace_id = $1
            AND s.observed_at < $2
            AND EXISTS (
              SELECT 1 FROM quota_snapshots newer
               WHERE newer.workspace_id = s.workspace_id
                 AND newer.scope = s.scope
                 AND newer.metric = s.metric
                 AND newer.window_key = s.window_key
                 AND newer.observed_at > s.observed_at)
            AND NOT EXISTS (SELECT 1 FROM quota_counters c WHERE c.last_snapshot_id = s.id)
            AND NOT EXISTS (SELECT 1 FROM quota_ledger l WHERE l.snapshot_id = s.id)
            AND NOT EXISTS (SELECT 1 FROM quota_admissions a WHERE a.snapshot_id = s.id)`,
        [workspaceId, snapshotsBefore],
      );
    });
  }
}
