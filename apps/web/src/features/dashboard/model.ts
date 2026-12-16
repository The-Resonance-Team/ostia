import type { ProviderName, RoutingReadiness, ScopeReason } from '@ostia/contracts';
import type { StatusTone } from '@/components/status-pill';
import { CAPABILITIES, type Capability, type Provider, type QuotaReport } from '@/lib/control-api';

/** How much of one API source is currently renderable. */
export type SourceState = 'loading' | 'error' | 'ready';

/** Ready, Blocked, Unmeasured - plus Disabled, which is "not set up", not a fault. */
export type ServiceStatus = 'ready' | 'blocked' | 'unmeasured' | 'disabled';

export const serviceStatusInfo: Record<ServiceStatus, { label: string; tone: StatusTone }> = {
  ready: { label: 'Ready', tone: 'good' },
  blocked: { label: 'Blocked', tone: 'danger' },
  unmeasured: { label: 'Unmeasured', tone: 'warning' },
  disabled: { label: 'Disabled', tone: 'neutral' },
};

export type HeadroomSummary =
  | {
      state: 'measured';
      percent: number;
      provider: ProviderName;
      account: string;
      capability: Capability;
    }
  | { state: 'unmeasured'; count: number }
  | { state: 'missing' };

export type ServiceOperation = {
  operation: RoutingReadiness['operation'];
  reason: ScopeReason;
  ready: boolean;
};

export type ServiceRow = {
  capability: Capability;
  status: ServiceStatus;
  /** Some but not every operation shares the row's status. */
  partial: boolean;
  providers: Provider[];
  configuredProviders: Provider[];
  operations: ServiceOperation[];
  blocked: ServiceOperation[];
  headroom: HeadroomSummary;
};

const BLOCKING_REASONS = new Set<ScopeReason>([
  'allowance-exhausted',
  'free-allowance-guard',
  'no-credentials',
  'outside-pin',
]);

/**
 * The first condition that keeps one operation from routing, in the router's
 * own gate order. A Provider that is entirely unconfigured reads as
 * `no-credentials`; the service row turns that into Disabled, not an error.
 */
export function operationReason(
  row: RoutingReadiness,
  configuredProviders: ReadonlySet<ProviderName>,
): ScopeReason {
  if (row.ready) return 'ready';
  if (row.blockedByAllowance) return 'free-allowance-guard';
  // An older API can answer without the per-candidate reasons: degrade, never crash.
  const candidates = row.candidates ?? [];
  const measured = candidates.find(
    (item) => item.reason === 'allowance-exhausted' && configuredProviders.has(item.provider),
  );
  if (measured) return 'allowance-exhausted';
  const unmeasured = candidates.find(
    (item) => item.reason === 'no-verified-allowance' && configuredProviders.has(item.provider),
  );
  if (unmeasured) return 'no-verified-allowance';
  const credentials = candidates.find(
    (item) => item.reason === 'no-credentials' && configuredProviders.has(item.provider),
  );
  if (credentials) return 'no-credentials';
  const pinned = candidates.find((item) => item.reason === 'outside-pin');
  if (pinned) return 'outside-pin';
  // Nothing usable from a configured Provider: treat it as missing setup.
  return 'no-credentials';
}

function serviceStatus(
  configuredProviderCount: number,
  operations: ServiceOperation[],
): ServiceStatus {
  if (configuredProviderCount === 0) return 'disabled';
  const reasons = operations.map((item) => item.reason);
  if (reasons.some((reason) => BLOCKING_REASONS.has(reason))) return 'blocked';
  if (reasons.includes('no-verified-allowance')) return 'unmeasured';
  if (operations.some((item) => item.ready)) return 'ready';
  return operations.length === 0 ? 'ready' : 'blocked';
}

export function headroomSummary(reports: QuotaReport[]): HeadroomSummary {
  const measured = reports.filter((report) => !report.unknown && report.headroomPercent !== null);
  if (measured.length) {
    const lowest = measured.toSorted(
      (a, b) => (a.headroomPercent ?? 0) - (b.headroomPercent ?? 0),
    )[0]!;
    return {
      state: 'measured',
      percent: lowest.headroomPercent!,
      provider: lowest.provider,
      account: lowest.account,
      capability: lowest.capability,
    };
  }
  if (reports.length) return { state: 'unmeasured', count: reports.length };
  return { state: 'missing' };
}

/** Worst status first: the order Services and the Overview rows read in. */
export const STATUS_ORDER: Record<ServiceStatus, number> = {
  blocked: 0,
  unmeasured: 1,
  disabled: 2,
  ready: 3,
};

/** One row per capability that at least one registered Provider serves, errors first. */
export function serviceRows(
  providers: Provider[],
  readiness: RoutingReadiness[],
  quotas: QuotaReport[],
): ServiceRow[] {
  const configured = new Set(
    providers.filter((provider) => provider.configured).map((provider) => provider.name),
  );
  return CAPABILITIES.flatMap<ServiceRow>((capability) => {
    const supporting = providers.filter((provider) => provider.capabilities.includes(capability));
    if (!supporting.length) return [];
    const names = new Set(supporting.map((provider) => provider.name));
    const operations = readiness
      .filter((row) => row.capability === capability)
      .map((row) => ({
        operation: row.operation,
        reason: operationReason(row, configured),
        ready: row.ready,
      }));
    const configuredProviders = supporting.filter((provider) => provider.configured);
    const status = serviceStatus(configuredProviders.length, operations);
    return [
      {
        capability,
        status,
        partial:
          operations.length > 1 &&
          operations.some((item) => item.ready) &&
          !operations.every((item) => item.ready),
        providers: supporting,
        configuredProviders,
        operations,
        blocked: operations.filter((item) => !item.ready),
        headroom: headroomSummary(
          quotas.filter((report) => report.capability === capability && names.has(report.provider)),
        ),
      },
    ];
  }).toSorted(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      CAPABILITIES.indexOf(a.capability) - CAPABILITIES.indexOf(b.capability),
  );
}
