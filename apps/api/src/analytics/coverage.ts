import type {
  AnalyticsCollector,
  AnalyticsCoverage,
  AnalyticsReport,
  AnalyticsSummary,
  QuotaMeasurement,
  QuotaObservation,
  QuotaReport,
  QuotaWindow as WireQuotaWindow,
  RouteEligibility,
  ScopeReason,
  ScopeStatus,
} from '@ostia/contracts';
import {
  SNAPSHOT_CLOCK_SKEW_MS,
  windowKey,
  type QuotaWindow,
} from '../platform/quota/quota-contract';
import type { ScopeIdentity } from './scope';

/** Headroom at or below this percentage is shown as low, never as ready. */
export const LOW_HEADROOM_PERCENT = 20;

/** One stored Provider measurement, in the platform's own vocabulary. */
export type StoredSnapshot = {
  readonly scope: string;
  readonly metric: string;
  readonly unit: string;
  readonly window: QuotaWindow;
  readonly limit: number;
  readonly used: number;
  readonly observedAt: string;
  readonly receivedAt: string;
  readonly expiresAt: string;
  readonly source: string;
  readonly revision: string;
};

/** One counter row: confirmed use plus in-flight holds. */
export type StoredCounter = {
  readonly scope: string;
  readonly metric: string;
  readonly windowKey: string;
  readonly capacity: number;
  readonly used: number;
  readonly reserved: number;
};

/** One collector attempt, from the collector run history. */
export type CollectorRun = {
  readonly provider: string;
  readonly capability: string;
  readonly account: string;
  readonly status: 'succeeded' | 'failed';
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly error: string | null;
};

/** One recorded provider/Control difference, from the ledger. */
export type DriftRecord = {
  readonly scope: string;
  readonly metric: string;
  readonly expected: number;
  readonly providerUsed: number;
  readonly delta: number;
  readonly observedAt: string;
};

/** Everything the read model knows about one scope, already tenant-scoped. */
export type ScopeEvidence = {
  readonly identity: ScopeIdentity;
  readonly configured: boolean;
  /** The latest snapshot per metric and window. */
  readonly latest: readonly StoredSnapshot[];
  /** Every snapshot observed inside the selected range, oldest first. */
  readonly samples: readonly StoredSnapshot[];
  readonly counters: readonly StoredCounter[];
  readonly drift?: DriftRecord;
  /** The last collector run for this scope, or null when it never ran. */
  readonly collector: AnalyticsCollector | null;
  /** The routing pin, when it names another Provider. */
  readonly pinnedTo?: string;
};

export type BuiltScope = AnalyticsReport['series'][number];

/** The wire window of a platform window: exact bounds are always kept. */
export function wireWindow(window: QuotaWindow, observedAt: string): WireQuotaWindow {
  if (window.kind === 'lifetime') return { kind: 'lifetime', endsAt: null };
  if (window.kind === 'rolling') {
    const endsAt = observedAt;
    return {
      kind: 'rolling',
      startsAt: new Date(Date.parse(endsAt) - window.durationSeconds * 1000).toISOString(),
      endsAt,
      durationMs: window.durationSeconds * 1000,
    };
  }
  const span = Date.parse(window.endsAt) - Date.parse(window.startsAt);
  const kind = span <= 36 * 3_600_000 ? 'day' : span <= 8 * 86_400_000 ? 'week' : 'month';
  return { kind, startsAt: window.startsAt, endsAt: window.endsAt };
}

/** The end of a window, or null when it never resets. */
export function windowEnd(window: QuotaWindow): string | null {
  if (window.kind === 'lifetime') return null;
  if (window.kind === 'rolling')
    return new Date(Date.now() + window.durationSeconds * 1000).toISOString();
  return window.endsAt;
}

/** Provider use plus this Control's confirmed and in-flight use. */
export function derivedUsed(counter: StoredCounter | undefined, providerUsed: number): number {
  if (!counter) return providerUsed;
  return Math.max(counter.used + counter.reserved, providerUsed);
}

/** The last collector state across scopes: the newest attempt, success and error. */
export function collectorState(runs: readonly CollectorRun[]): AnalyticsCollector | null {
  if (runs.length === 0) return null;
  const latest = (pick: (run: CollectorRun) => string | null) =>
    runs
      .map(pick)
      .filter((value): value is string => value !== null)
      .toSorted((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const failure = runs
    .filter((run) => run.status === 'failed')
    .toSorted((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt))[0];
  const lastAttemptAt = latest((run) => run.startedAt);
  const lastSuccessAt = latest((run) => (run.status === 'succeeded' ? run.finishedAt : null));
  return {
    lastAttemptAt,
    lastSuccessAt,
    lastErrorAt: failure?.finishedAt ?? null,
    lastError: failure?.error ?? null,
  };
}

/** The collector state of one scope, from its own runs. */
export function scopeCollector(runs: readonly CollectorRun[]): AnalyticsCollector | null {
  const ordered = [...runs].toSorted((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return collectorState(ordered);
}

export type Judgement = { readonly status: ScopeStatus; readonly reason: ScopeReason };

/**
 * The one-line judgement for a scope.
 *
 * A measurement is only an allowance while it is fresh and its window has not
 * ended. Anything else is unmeasured with the reason that separates "never
 * ran" from "ran and failed" from "ran, but the answer is stale".
 */
export function scopeJudgement({
  configured,
  latest,
  counters = [],
  collector,
  pinnedTo,
  provider,
  now = Date.now(),
}: {
  configured: boolean;
  latest: readonly StoredSnapshot[];
  counters?: readonly StoredCounter[];
  collector: AnalyticsCollector | null;
  pinnedTo?: string;
  provider: string;
  now?: number;
}): Judgement {
  if (!configured) return { status: 'blocked', reason: 'no-credentials' };
  if (pinnedTo !== undefined && pinnedTo !== provider)
    return { status: 'blocked', reason: 'outside-pin' };
  if (latest.length === 0)
    return {
      status: 'unmeasured',
      reason:
        collector === null
          ? 'collector-not-run'
          : collectorFailing(collector)
            ? 'collector-error'
            : 'no-verified-allowance',
    };
  const fresh = latest.filter(
    (snapshot) =>
      freshAt(snapshot.observedAt, snapshot.expiresAt, now) && windowOpen(snapshot.window, now),
  );
  if (fresh.length === 0) return { status: 'unmeasured', reason: 'stale-allowance' };
  const headroom = headroomOf(fresh, counters);
  if (headroom !== null && headroom <= 0)
    return { status: 'blocked', reason: 'allowance-exhausted' };
  if (headroom !== null && headroom < LOW_HEADROOM_PERCENT)
    return { status: 'ready', reason: 'low-allowance' };
  return { status: 'ready', reason: 'ready' };
}

/** Freshness: observed not in the future beyond clock skew and not past its expiry. */
export function freshAt(observedAt: string, expiresAt: string, now: number): boolean {
  const observed = Date.parse(observedAt);
  const expires = Date.parse(expiresAt);
  return (
    Number.isFinite(observed) &&
    Number.isFinite(expires) &&
    observed <= now + SNAPSHOT_CLOCK_SKEW_MS &&
    now < expires
  );
}

function windowOpen(window: QuotaWindow, now: number): boolean {
  if (window.kind === 'lifetime') return true;
  if (window.kind === 'rolling') return true;
  return Date.parse(window.endsAt) > now;
}

/** True when the newest collector answer is an error, not an old one. */
export function collectorFailing(collector: AnalyticsCollector): boolean {
  return (
    collector.lastErrorAt !== null &&
    (collector.lastSuccessAt === null ||
      Date.parse(collector.lastErrorAt) > Date.parse(collector.lastSuccessAt))
  );
}

/**
 * The lowest remaining fraction across fresh snapshots, or null when none.
 * A counter adds this Control's confirmed and in-flight use to the Provider
 * baseline, so headroom never overstates what is left.
 */
export function headroomOf(
  snapshots: readonly StoredSnapshot[],
  counters: readonly StoredCounter[] = [],
): number | null {
  const values = snapshots.flatMap((snapshot) => {
    // A zero or negative limit is no allowance at all. Skipping it would make
    // the scope look unknown, and an unknown scope is judged ready.
    if (snapshot.limit <= 0) return [0];
    const counter = counters.find(
      (row) => row.metric === snapshot.metric && row.windowKey === windowKey(snapshot.window),
    );
    const used = derivedUsed(counter, snapshot.used);
    return [Math.min(Math.max((snapshot.limit - used) / snapshot.limit, 0), 1) * 100];
  });
  return values.length === 0 ? null : Math.min(...values);
}

/**
 * One scope as the dashboard reads it: the allowance number, the observation
 * series and the coverage judgement share the same evidence, so the table and
 * the chart never disagree.
 */
export function buildScope(evidence: ScopeEvidence, now = Date.now()): BuiltScope {
  const { identity, latest, samples, counters } = evidence;
  const judgement = scopeJudgement({
    configured: evidence.configured,
    latest,
    counters,
    collector: evidence.collector,
    pinnedTo: evidence.pinnedTo,
    provider: identity.provider,
    now,
  });
  const counterFor = (snapshot: StoredSnapshot) =>
    counters.find(
      (counter) =>
        counter.scope === snapshot.scope &&
        counter.metric === snapshot.metric &&
        counter.windowKey === windowKey(snapshot.window),
    );
  const measurementRows = latest.map((snapshot) => {
    const counter = counterFor(snapshot);
    const used = derivedUsed(counter, snapshot.used);
    const remaining = Math.max(0, snapshot.limit - used);
    return {
      snapshot,
      counter,
      used,
      remaining,
      headroomPercent: snapshot.limit > 0 ? (remaining / snapshot.limit) * 100 : null,
    };
  });
  const freshRows = measurementRows.filter(
    ({ snapshot }) =>
      freshAt(snapshot.observedAt, snapshot.expiresAt, now) && windowOpen(snapshot.window, now),
  );
  const primary = [...freshRows].sort(
    (a, b) => (a.headroomPercent ?? 101) - (b.headroomPercent ?? 101),
  )[0];
  const headroomPercent =
    freshRows.length === 0
      ? null
      : Math.min(...freshRows.map(({ headroomPercent }) => headroomPercent ?? 0));
  const measurement: QuotaMeasurement | undefined =
    measurementRows.length === 0
      ? undefined
      : {
          source: latest[0]!.source,
          observedAt: latest
            .map(({ observedAt }) => observedAt)
            .toSorted()
            .at(-1)!,
          expiresAt: latest.map(({ expiresAt }) => expiresAt).toSorted()[0]!,
          resetsAt: resetAtOf(latest),
          metrics: measurementRows.map(({ snapshot, used, remaining, counter }) => ({
            metric: snapshot.metric,
            unit: snapshot.unit,
            limit: snapshot.limit,
            used,
            remaining,
            selfUsed: counter?.reserved ?? 0,
            window: wireWindow(snapshot.window, snapshot.observedAt),
          })),
        };
  const scope: QuotaReport = {
    provider: identity.provider,
    account: identity.account,
    capability: identity.capability,
    headroomPercent,
    usage: primary
      ? { limit: primary.snapshot.limit, used: primary.used, remaining: primary.remaining }
      : null,
    measurement,
    observedAt: measurement?.observedAt,
    source: measurement?.source ?? null,
    headroom: headroomPercent === null ? 0 : headroomPercent / 100,
    unknown: headroomPercent === null,
    reason: judgement.reason,
    configured: evidence.configured,
    eligibility: eligibilityFor(judgement),
  };
  const observations = samples.map((snapshot): QuotaObservation => {
    const counter = counterFor(snapshot);
    const used = derivedUsed(counter, snapshot.used);
    const remaining = Math.max(0, snapshot.limit - used);
    const fresh =
      freshAt(snapshot.observedAt, snapshot.expiresAt, now) && windowOpen(snapshot.window, now);
    return {
      observedAt: snapshot.observedAt,
      headroomPercent: fresh && snapshot.limit > 0 ? (remaining / snapshot.limit) * 100 : null,
      used,
      limit: snapshot.limit,
      measurement: {
        source: snapshot.source,
        observedAt: snapshot.observedAt,
        expiresAt: snapshot.expiresAt,
        resetsAt: snapshot.window.kind === 'fixed' ? snapshot.window.endsAt : null,
        metrics: [
          {
            metric: snapshot.metric,
            unit: snapshot.unit,
            limit: snapshot.limit,
            used,
            remaining,
            selfUsed: counter?.reserved ?? 0,
            window: wireWindow(snapshot.window, snapshot.observedAt),
          },
        ],
      },
    };
  });
  const coverage: AnalyticsCoverage = {
    configured: evidence.configured,
    status: judgement.status,
    reason: judgement.reason,
    lastMeasuredAt:
      latest
        .map(({ observedAt }) => observedAt)
        .toSorted()
        .at(-1) ?? null,
    lastSampleAt: observations.at(-1)?.observedAt ?? null,
    samplesInRange: observations.length,
    eligibility: eligibilityFor(judgement),
    freshness: latest.length === 0 ? 'missing' : freshRows.length === 0 ? 'stale' : 'fresh',
    resetAt: resetAtOf(latest),
    ...(evidence.drift && {
      drift: {
        metric: evidence.drift.metric,
        expected: evidence.drift.expected,
        provider: evidence.drift.providerUsed,
        delta: evidence.drift.delta,
        observedAt: evidence.drift.observedAt,
      },
    }),
  };
  return { scope, samples: observations, coverage };
}

function eligibilityFor({ status, reason }: Judgement): RouteEligibility[] {
  return [{ operation: 'act', eligible: status === 'ready', reason }];
}

/** The earliest end among the measured windows: when the next reset happens. */
export function resetAtOf(snapshots: readonly StoredSnapshot[]): string | null {
  const ends = snapshots.flatMap(({ window }) => {
    if (window.kind === 'lifetime') return [];
    return [window.kind === 'fixed' ? window.endsAt : null];
  });
  const values = ends.filter((value): value is string => value !== null).toSorted();
  return values[0] ?? null;
}

/** Counts for the summary line. */
export function summarize(series: readonly BuiltScope[]): AnalyticsSummary {
  const count = (status: ScopeStatus) =>
    series.filter(({ coverage }) => coverage.status === status).length;
  return {
    ready: count('ready'),
    blocked: count('blocked'),
    unmeasured: count('unmeasured'),
    measured: series.filter(({ coverage }) => coverage.samplesInRange > 0).length,
    total: series.length,
  };
}

/**
 * Why the headroom chart has no points. The order is what an operator can act
 * on first: a failing collector, missing credentials, a collector that never
 * ran, then a range without observations.
 */
export function chartReasonFor(
  series: readonly BuiltScope[],
  collector: AnalyticsCollector | null,
): ScopeReason | null {
  if (series.some(({ samples }) => samples.some(({ headroomPercent }) => headroomPercent !== null)))
    return null;
  if (series.length === 0) return null;
  if (collector?.lastError) return 'collector-error';
  if (series.every(({ coverage }) => !coverage.configured)) return 'no-credentials';
  if (collector === null) return 'collector-not-run';
  if (series.some(({ coverage }) => coverage.samplesInRange === 0 && coverage.lastMeasuredAt))
    return 'no-data-in-range';
  return 'no-verified-allowance';
}

/** The complete Analytics answer from already-scoped evidence. */
export function buildReport({
  from,
  to,
  collector,
  series,
}: {
  from: string;
  to: string;
  collector: AnalyticsCollector | null;
  series: readonly BuiltScope[];
}): AnalyticsReport {
  return {
    from,
    to,
    collector,
    summary: summarize(series),
    chartReason: chartReasonFor(series, collector),
    series,
  };
}
