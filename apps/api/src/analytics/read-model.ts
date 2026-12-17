import { Inject, Injectable } from '@nestjs/common';
import {
  type AdapterSurface,
  type AnalyticsCollector,
  type AnalyticsReport,
  type Capability,
  type ProviderName,
  type QuotaObservation,
  type QuotaReport,
} from '@ostia/contracts';
import { asIso, asIsoOrNull, asJson, asNumber } from '../platform/database-values';
import type { SqlDatabase } from '../platform/database';
import { CredentialStore, type CredentialMetadata } from '../platform/credentials/credential-store';
import type { QuotaWindow } from '../platform/quota/quota-contract';
import { ANALYTICS_PROVIDERS } from './analytics.tokens';
import {
  buildReport,
  buildScope,
  collectorState,
  scopeCollector,
  type CollectorRun,
  type DriftRecord,
  type ScopeEvidence,
  type StoredCounter,
  type StoredSnapshot,
} from './coverage';
import { DEFAULT_ACCOUNT, formatScope, type ScopeIdentity } from './scope';

/** One registered Provider, as the composition root hands it to the read model. */
export type ProviderDirectoryEntry = {
  readonly name: ProviderName;
  readonly capabilities: readonly Capability[];
  readonly mode: 'live' | 'configuration';
};

type SnapshotRow = {
  scope: string;
  metric: string;
  window_spec: unknown;
  unit: string;
  capacity: unknown;
  used: unknown;
  observed_at: unknown;
  received_at: unknown;
  expires_at: unknown;
  source: string;
  revision: string;
};

type CounterRow = {
  scope: string;
  metric: string;
  window_key: string;
  capacity: unknown;
  used: unknown;
  reserved: unknown;
};

type CollectorRunRow = {
  provider: string;
  capability: string;
  account: string;
  status: 'succeeded' | 'failed';
  started_at: unknown;
  finished_at: unknown;
  error: string | null;
};

type DriftRow = {
  scope: string;
  metric: string;
  detail: unknown;
  created_at: unknown;
};

const SNAPSHOT_COLUMNS = `scope, metric, window_spec, unit, capacity, used, observed_at,
  received_at, expires_at, source, revision`;

/** A default window for ranges the caller left open: the shortest free month. */
export const DEFAULT_RANGE_MS = 30 * 86_400_000;

@Injectable()
export class AnalyticsReadModel {
  constructor(
    private readonly db: SqlDatabase,
    private readonly credentials: CredentialStore,
    @Inject(ANALYTICS_PROVIDERS) private readonly providers: readonly ProviderDirectoryEntry[],
  ) {}

  /**
   * The adapter directory the dashboard filters on.
   *
   * Account labels come from the Credential store; a Provider with no stored
   * Credential still gets one `default` surface with `configured: false`, so
   * the Quotas screen shows an honest "No account" row instead of hiding the
   * Provider.
   */
  async surfaces(workspaceId: string): Promise<AdapterSurface[]> {
    const metadata = await this.credentials.list(workspaceId);
    return surfacesFrom(metadata, this.providers);
  }

  /** Every Provider scope with its allowance, freshness and routing reason. */
  async reports(workspaceId: string, capability?: Capability): Promise<QuotaReport[]> {
    const [metadata, pin] = await Promise.all([
      this.credentials.list(workspaceId),
      this.pin(workspaceId),
    ]);
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const [latest, counters, runs] = await Promise.all([
        db.query<SnapshotRow>(
          `SELECT DISTINCT ON (scope, metric, window_key) ${SNAPSHOT_COLUMNS}
           FROM quota_snapshots WHERE workspace_id = $1
           ORDER BY scope, metric, window_key, observed_at DESC, received_at DESC`,
          [workspaceId],
        ),
        db.query<CounterRow>(
          `SELECT scope, metric, window_key, capacity, used, reserved
           FROM quota_counters WHERE workspace_id = $1`,
          [workspaceId],
        ),
        db.query<CollectorRunRow>(
          `SELECT provider, capability, account, status, started_at, finished_at, error
           FROM collector_runs WHERE workspace_id = $1 ORDER BY started_at DESC LIMIT 500`,
          [workspaceId],
        ),
      ]);
      const grouped = groupEvidence({ latest, counters, samples: [], runs, drift: [] });
      const collector = collectorState(runs.map(collectorRun));
      const surfaces = surfacesFrom(metadata, this.providers).filter(
        (surface) => capability === undefined || surface.capability === capability,
      );
      return surfaces.map((surface) => {
        const identity: ScopeIdentity = {
          provider: surface.provider,
          capability: surface.capability,
          account: surface.account,
        };
        const scope = formatScope(identity);
        const evidence: ScopeEvidence = {
          identity,
          configured: surface.configured,
          latest: grouped.latest.get(scope) ?? [],
          samples: [],
          counters: grouped.counters.get(scope) ?? [],
          collector: scopeCollector(grouped.runs.get(scope) ?? []) ?? collector,
          ...(pin === null ? {} : { pinnedTo: pin }),
        };
        return buildScope(evidence, Date.now()).scope;
      });
    });
  }

  /** The last collector attempt, success and error across the Workspace. */
  async collector(workspaceId: string): Promise<AnalyticsCollector | null> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const runs = await db.query<CollectorRunRow>(
        `SELECT provider, capability, account, status, started_at, finished_at, error
         FROM collector_runs WHERE workspace_id = $1 ORDER BY started_at DESC LIMIT 500`,
        [workspaceId],
      );
      const fromRuns = collectorState(runs.map(collectorRun));
      if (fromRuns) return fromRuns;
      // No collector run was recorded: a stored snapshot is still a successful
      // measurement, and no snapshot at all means the collector never ran.
      const rows = await db.query<{ last: unknown }>(
        'SELECT max(received_at)::text AS last FROM quota_snapshots WHERE workspace_id = $1',
        [workspaceId],
      );
      const last = asIsoOrNull(rows[0]?.last);
      return last
        ? { lastAttemptAt: last, lastSuccessAt: last, lastErrorAt: null, lastError: null }
        : null;
    });
  }

  /** The Analytics screen's report: scope coverage plus one series per scope. */
  async analytics(
    workspaceId: string,
    filter: {
      provider?: ProviderName;
      capability?: Capability;
      account?: string;
      from: string;
      to: string;
    },
  ): Promise<AnalyticsReport> {
    const [metadata, pin] = await Promise.all([
      this.credentials.list(workspaceId),
      this.pin(workspaceId),
    ]);
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const [latest, samples, counters, runs, drift] = await Promise.all([
        db.query<SnapshotRow>(
          `SELECT DISTINCT ON (scope, metric, window_key) ${SNAPSHOT_COLUMNS}
           FROM quota_snapshots WHERE workspace_id = $1
           ORDER BY scope, metric, window_key, observed_at DESC, received_at DESC`,
          [workspaceId],
        ),
        db.query<SnapshotRow>(
          `SELECT ${SNAPSHOT_COLUMNS} FROM quota_snapshots
           WHERE workspace_id = $1 AND observed_at >= $2 AND observed_at <= $3
           ORDER BY observed_at, received_at`,
          [workspaceId, filter.from, filter.to],
        ),
        db.query<CounterRow>(
          `SELECT scope, metric, window_key, capacity, used, reserved
           FROM quota_counters WHERE workspace_id = $1`,
          [workspaceId],
        ),
        db.query<CollectorRunRow>(
          `SELECT provider, capability, account, status, started_at, finished_at, error
           FROM collector_runs WHERE workspace_id = $1 ORDER BY started_at DESC LIMIT 500`,
          [workspaceId],
        ),
        db.query<DriftRow>(
          `SELECT c.scope, c.metric, l.detail, l.created_at
           FROM quota_ledger l JOIN quota_counters c ON c.id = l.counter_id
           WHERE l.workspace_id = $1 AND l.kind = 'reconcile' AND l.detail ? 'drift'
           ORDER BY l.id DESC LIMIT 500`,
          [workspaceId],
        ),
      ]);
      const grouped = groupEvidence({ latest, counters, samples, runs, drift });
      const collector = collectorState(runs.map(collectorRun));
      const series = surfacesFrom(metadata, this.providers)
        .filter(
          (surface) =>
            (filter.provider === undefined || surface.provider === filter.provider) &&
            (filter.capability === undefined || surface.capability === filter.capability) &&
            (filter.account === undefined || surface.account === filter.account),
        )
        .map((surface) => {
          const identity: ScopeIdentity = {
            provider: surface.provider,
            capability: surface.capability,
            account: surface.account,
          };
          const scope = formatScope(identity);
          const driftRecord = grouped.drift.get(scope);
          const evidence: ScopeEvidence = {
            identity,
            configured: surface.configured,
            latest: grouped.latest.get(scope) ?? [],
            samples: grouped.samples.get(scope) ?? [],
            counters: grouped.counters.get(scope) ?? [],
            ...(driftRecord === undefined ? {} : { drift: driftRecord }),
            collector: scopeCollector(grouped.runs.get(scope) ?? []) ?? collector,
            ...(pin === null ? {} : { pinnedTo: pin }),
          };
          return buildScope(evidence, Date.now());
        });
      return buildReport({ from: filter.from, to: filter.to, collector, series });
    });
  }

  /** One scope's current allowance, reset and recorded history in a range. */
  async observations(
    workspaceId: string,
    identity: ScopeIdentity,
    from: string,
    to: string,
  ): Promise<{ report: QuotaReport; resetsAt: string | null; history: QuotaObservation[] }> {
    const [metadata, pin] = await Promise.all([
      this.credentials.list(workspaceId),
      this.pin(workspaceId),
    ]);
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const scope = formatScope(identity);
      const [latest, samples, counters, runs, drift] = await Promise.all([
        db.query<SnapshotRow>(
          `SELECT DISTINCT ON (scope, metric, window_key) ${SNAPSHOT_COLUMNS}
           FROM quota_snapshots WHERE workspace_id = $1 AND scope = $2
           ORDER BY scope, metric, window_key, observed_at DESC, received_at DESC`,
          [workspaceId, scope],
        ),
        db.query<SnapshotRow>(
          `SELECT ${SNAPSHOT_COLUMNS} FROM quota_snapshots
           WHERE workspace_id = $1 AND scope = $2 AND observed_at >= $3 AND observed_at <= $4
           ORDER BY observed_at, received_at`,
          [workspaceId, scope, from, to],
        ),
        db.query<CounterRow>(
          `SELECT scope, metric, window_key, capacity, used, reserved
           FROM quota_counters WHERE workspace_id = $1 AND scope = $2`,
          [workspaceId, scope],
        ),
        db.query<CollectorRunRow>(
          `SELECT provider, capability, account, status, started_at, finished_at, error
           FROM collector_runs
           WHERE workspace_id = $1 AND provider = $2 AND capability = $3 AND account = $4
           ORDER BY started_at DESC LIMIT 200`,
          [workspaceId, identity.provider, identity.capability, identity.account],
        ),
        db.query<DriftRow>(
          `SELECT c.scope, c.metric, l.detail, l.created_at
           FROM quota_ledger l JOIN quota_counters c ON c.id = l.counter_id
           WHERE l.workspace_id = $1 AND c.scope = $2 AND l.kind = 'reconcile' AND l.detail ? 'drift'
           ORDER BY l.id DESC LIMIT 1`,
          [workspaceId, scope],
        ),
      ]);
      const grouped = groupEvidence({ latest, counters, samples, runs, drift });
      const driftRecord = grouped.drift.get(scope);
      const surface = surfacesFrom(metadata, this.providers).find(
        (row) =>
          row.provider === identity.provider &&
          row.capability === identity.capability &&
          row.account === identity.account,
      );
      const evidence: ScopeEvidence = {
        identity,
        configured: surface?.configured ?? false,
        latest: grouped.latest.get(scope) ?? [],
        samples: grouped.samples.get(scope) ?? [],
        counters: grouped.counters.get(scope) ?? [],
        ...(driftRecord === undefined ? {} : { drift: driftRecord }),
        collector: scopeCollector(runs.map(collectorRun)),
        ...(pin === null ? {} : { pinnedTo: pin }),
      };
      const scopeRow = buildScope(evidence, Date.now());
      return {
        report: scopeRow.scope,
        resetsAt: scopeRow.coverage.resetAt ?? null,
        history: [...scopeRow.samples],
      };
    });
  }

  /** Drift entries in a range: the Provider read differed from the counter. */
  async drift(
    workspaceId: string,
    from: string,
    to: string,
  ): Promise<{ scope: string; metric: string; drift: number; at: string }[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<DriftRow>(
        `SELECT c.scope, c.metric, l.detail, l.created_at
         FROM quota_ledger l JOIN quota_counters c ON c.id = l.counter_id
         WHERE l.workspace_id = $1 AND l.kind = 'reconcile'
           AND l.created_at >= $2 AND l.created_at <= $3 AND l.detail ? 'drift'
         ORDER BY l.id DESC LIMIT 500`,
        [workspaceId, from, to],
      );
      return rows.map((row) => ({
        scope: row.scope,
        metric: row.metric,
        drift: asNumber(asJson<Record<string, unknown>>(row.detail).drift as number),
        at: asIso(row.created_at),
      }));
    });
  }

  /** The routing pin: one Workspace preference, null when automatic. */
  async pin(workspaceId: string): Promise<ProviderName | null> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<{ value: unknown }>(
        `SELECT value FROM control_preferences WHERE workspace_id = $1 AND name = 'routing.pin'`,
        [workspaceId],
      );
      const value = rows[0] ? asJson<unknown>(rows[0].value) : null;
      return typeof value === 'string' ? (value as ProviderName) : null;
    });
  }

  async setPin(workspaceId: string, provider: ProviderName | null): Promise<void> {
    await this.db.withWorkspace(workspaceId, async (db) => {
      await db.query(
        `INSERT INTO control_preferences (workspace_id, name, value, updated_at)
         VALUES ($1, 'routing.pin', $2::jsonb, now())
         ON CONFLICT (workspace_id, name)
         DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [workspaceId, JSON.stringify(provider)],
      );
    });
  }
}

function snapshot(row: SnapshotRow): StoredSnapshot {
  return {
    scope: row.scope,
    metric: row.metric,
    unit: row.unit,
    window: asJson<QuotaWindow>(row.window_spec),
    limit: asNumber(row.capacity),
    used: asNumber(row.used),
    observedAt: asIso(row.observed_at),
    receivedAt: asIso(row.received_at),
    expiresAt: asIso(row.expires_at),
    source: row.source,
    revision: row.revision,
  };
}

function counter(row: CounterRow): StoredCounter {
  return {
    scope: row.scope,
    metric: row.metric,
    windowKey: row.window_key,
    capacity: asNumber(row.capacity),
    used: asNumber(row.used),
    reserved: asNumber(row.reserved),
  };
}

function collectorRun(row: CollectorRunRow): CollectorRun {
  return {
    provider: row.provider,
    capability: row.capability,
    account: row.account,
    status: row.status,
    startedAt: asIso(row.started_at),
    finishedAt: asIso(row.finished_at),
    error: row.error,
  };
}

function driftRecord(row: DriftRow): DriftRecord {
  const detail = asJson<Record<string, unknown>>(row.detail);
  return {
    scope: row.scope,
    metric: row.metric,
    expected: asNumber(detail.localUsed),
    providerUsed: asNumber(detail.providerUsed),
    delta: asNumber(detail.drift),
    observedAt: asIso(row.created_at),
  };
}

function groupEvidence(input: {
  latest: readonly SnapshotRow[];
  samples: readonly SnapshotRow[];
  counters: readonly CounterRow[];
  runs: readonly CollectorRunRow[];
  drift: readonly DriftRow[];
}) {
  const latest = new Map<string, StoredSnapshot[]>();
  for (const row of input.latest) {
    const value = snapshot(row);
    const list = latest.get(value.scope);
    if (list) list.push(value);
    else latest.set(value.scope, [value]);
  }
  const samples = new Map<string, StoredSnapshot[]>();
  for (const row of input.samples) {
    const value = snapshot(row);
    const list = samples.get(value.scope);
    if (list) list.push(value);
    else samples.set(value.scope, [value]);
  }
  const counters = new Map<string, StoredCounter[]>();
  for (const row of input.counters) {
    const value = counter(row);
    const list = counters.get(value.scope);
    if (list) list.push(value);
    else counters.set(value.scope, [value]);
  }
  const runs = new Map<string, CollectorRun[]>();
  for (const row of input.runs) {
    const value = collectorRun(row);
    const key = formatScope({
      provider: value.provider as ProviderName,
      capability: value.capability as Capability,
      account: value.account,
    });
    const list = runs.get(key);
    if (list) list.push(value);
    else runs.set(key, [value]);
  }
  const drift = new Map<string, DriftRecord>();
  for (const row of input.drift) {
    const value = driftRecord(row);
    if (!drift.has(value.scope)) drift.set(value.scope, value);
  }
  return { latest, samples, counters, runs, drift };
}

/** The directory rows for stored Credential metadata; no secret is read. */
export function surfacesFrom(
  metadata: readonly CredentialMetadata[],
  providers: readonly ProviderDirectoryEntry[],
): AdapterSurface[] {
  const accounts = new Map<string, Set<string>>();
  for (const row of metadata) {
    const set = accounts.get(row.provider) ?? new Set<string>();
    set.add(row.account);
    accounts.set(row.provider, set);
  }
  return providers
    .flatMap((provider) => {
      const stored = [...(accounts.get(provider.name) ?? [])].sort();
      const labels = stored.length > 0 ? stored : [DEFAULT_ACCOUNT];
      return provider.capabilities.flatMap((capability) =>
        labels.map((account) => ({
          provider: provider.name,
          capability,
          account,
          configured: stored.includes(account),
          inventory: provider.mode === 'live' ? ('remote' as const) : ('configuration' as const),
          act: false,
          provisionKinds: [],
        })),
      );
    })
    .sort(
      (a, b) =>
        a.provider.localeCompare(b.provider) ||
        a.capability.localeCompare(b.capability) ||
        a.account.localeCompare(b.account),
    );
}
