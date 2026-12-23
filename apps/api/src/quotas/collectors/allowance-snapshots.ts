import type { QuotaWindow as ProviderWindow } from '@ostia/contracts';
import { formatScope, type ScopeIdentity } from '../../analytics/scope';
import { ACCOUNT_CREDENTIAL_SCOPE } from '../../credentials/credentials';
import type {
  CredentialAddress,
  CredentialMetadata,
} from '../../platform/credentials/credential-store';
import {
  isQuotaUnit,
  type QuotaSnapshot,
  type QuotaWindow,
} from '../../platform/quota/quota-contract';
import type { CollectedAllowance, ProviderCollector } from './allowance';

const DAY_MS = 86_400_000;

/** The same instant one UTC calendar month earlier, clamped to that month's length. */
function previousMonth(instant: number): number {
  const date = new Date(instant);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() - 1;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    month,
    Math.min(date.getUTCDate(), length),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  );
}

/**
 * The platform window of one Provider-reported window.
 *
 * The ledger keys a window by both ends. Some Providers report only the reset
 * instant, so the start is derived from it (one day, one week or one calendar
 * month earlier). The derivation is a pure function of the reset instant, so
 * every measurement of one period lands on one ledger key.
 */
export function platformWindow(window: ProviderWindow): QuotaWindow {
  if (window.kind === 'lifetime') return { kind: 'lifetime' };
  if (window.kind === 'rolling') {
    return { kind: 'rolling', durationSeconds: Math.round(window.durationMs / 1_000) };
  }
  const end = Date.parse(window.endsAt);
  if (!Number.isFinite(end)) throw new Error('A Provider window has no readable end.');
  const derived =
    window.kind === 'day'
      ? end - DAY_MS
      : window.kind === 'week'
        ? end - 7 * DAY_MS
        : previousMonth(end);
  const start = window.startsAt === undefined ? derived : Date.parse(window.startsAt);
  if (!Number.isFinite(start) || start >= end)
    throw new Error('A Provider window has no usable start.');
  return {
    kind: 'fixed',
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
  };
}

/**
 * The snapshots one verified Provider answer proves for one scope.
 *
 * Every measurement carries its own observation instant as its revision, so a
 * later run is a newer piece of evidence even when the counters did not move:
 * freshness is judged from the newest observation, and a run that stored
 * nothing new would let a healthy scope go stale.
 */
export function allowanceSnapshots(
  workspaceId: string,
  identity: ScopeIdentity,
  allowance: CollectedAllowance,
): QuotaSnapshot[] {
  const observedAt = new Date(allowance.cutoff).toISOString();
  return allowance.metrics.map((metric) => {
    if (!isQuotaUnit(metric.unit))
      throw new Error(`The Provider measured an unknown unit "${metric.unit}".`);
    return {
      workspaceId,
      scope: formatScope(identity),
      metric: metric.metric,
      unit: metric.unit,
      window: platformWindow(metric.window),
      limit: metric.limit,
      used: metric.used,
      observedAt,
      expiresAt: new Date(allowance.expiresAt).toISOString(),
      source: allowance.source,
      revision: `collected@${observedAt}`,
    };
  });
}

/** One Account a collector can measure, with where each of its Credential fields is stored. */
export type CollectionTarget = {
  readonly collector: ProviderCollector;
  readonly account: string;
  readonly addresses: Readonly<Record<string, CredentialAddress>>;
};

/**
 * The Accounts a Workspace has Credentials for, per collector.
 *
 * A field is stored either under the collector's own Capability or, for the
 * Account-level fields that several Capabilities share, under the shared
 * scope; the collector's own Capability wins. An Account missing any field a
 * collector reads is not a target: an unconfigured Account is not a failure.
 * Only metadata is read here, never a value.
 */
export function collectionTargets(
  workspaceId: string,
  metadata: readonly CredentialMetadata[],
  collectors: readonly ProviderCollector[],
): CollectionTarget[] {
  const targets: CollectionTarget[] = [];
  for (const collector of collectors) {
    const accounts = [
      ...new Set(
        metadata.filter((row) => row.provider === collector.provider).map((row) => row.account),
      ),
    ].sort();
    for (const account of accounts) {
      const addressOf = (field: string): CredentialAddress | undefined => {
        const stored = (capability: string) =>
          metadata.find(
            (row) =>
              row.provider === collector.provider &&
              row.account === account &&
              row.capability === capability &&
              row.field === field,
          );
        const row = stored(collector.capability) ?? stored(ACCOUNT_CREDENTIAL_SCOPE);
        return row
          ? {
              workspaceId,
              provider: row.provider,
              account: row.account,
              capability: row.capability,
              field: row.field,
            }
          : undefined;
      };
      // The first fully present layout wins: the modern document before the
      // Hub-era per-field pair.
      for (const layout of collector.fieldSets ?? [collector.fields]) {
        const addresses: Record<string, CredentialAddress> = {};
        for (const field of layout) {
          const address = addressOf(field);
          if (address) addresses[field] = address;
        }
        if (layout.every((field) => field in addresses)) {
          targets.push({ collector, account, addresses });
          break;
        }
      }
    }
  }
  return targets;
}
