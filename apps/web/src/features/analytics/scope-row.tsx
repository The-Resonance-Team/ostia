import type { RouteEligibility } from '@ostia/contracts';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import { Badge } from '@/components/ui/badge';
import {
  capabilityLabel,
  percentLabel,
  providerLabel,
  scopeReasonInfo,
  scopeStatusInfo,
} from '@/lib/operations-display';
import type { GroupBy } from './toolbar';
import { measuredAt, type AnalyticsSeries } from './scope-coverage-model';

export function ScopeCard({ row, group }: { row: AnalyticsSeries; group: GroupBy }) {
  const { scope, coverage } = row;
  const status = scopeStatusInfo[coverage.status];
  const reason = scopeReasonInfo[coverage.reason];
  const lastMeasured = measuredAt(row);
  return (
    <article className="bg-card rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium break-words">
            {group === 'service'
              ? `${providerLabel(scope.provider)} · ${scope.account}`
              : `${scope.account} · ${capabilityLabel(scope.capability)}`}
          </p>
          <p className="text-muted-foreground text-xs">
            {group === 'service'
              ? capabilityLabel(scope.capability)
              : providerLabel(scope.provider)}
          </p>
        </div>
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
      </div>
      <p className="mt-2 text-xs">
        <span className="font-medium">{reason.label}</span>
        <span className="text-muted-foreground"> · {reason.detail}</span>
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        <div>
          <dt className="text-muted-foreground">Used / Allowance</dt>
          <dd className="tabular-nums">
            {scope.usage ? (
              `${scope.usage.used.toLocaleString()} / ${scope.usage.limit.toLocaleString()}`
            ) : (
              <Missing />
            )}
          </dd>
        </div>
        <div className="text-right">
          <dt className="text-muted-foreground">Headroom</dt>
          <dd className="tabular-nums">
            {scope.headroomPercent === null ? <Missing /> : percentLabel(scope.headroomPercent)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last measured</dt>
          <dd className="tabular-nums">
            {lastMeasured ? timestampLabel(lastMeasured) : <Missing />}
            {lastMeasured && coverage.samplesInRange === 0 && (
              <span className="text-muted-foreground"> (outside range)</span>
            )}
          </dd>
        </div>
        <div className="text-right">
          <dt className="text-muted-foreground">Route eligibility</dt>
          <dd className="mt-0.5 flex justify-end">
            <Eligibility eligibility={coverage.eligibility} />
          </dd>
        </div>
      </dl>
    </article>
  );
}

export function ScopeIdentity({
  scope,
  group,
  withLogo,
}: {
  scope: AnalyticsSeries['scope'];
  group: GroupBy;
  withLogo?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      {withLogo && <ProviderLogo provider={scope.provider} compact />}
      <p className="min-w-0 truncate text-sm">
        <span className="font-medium">
          {group === 'service' ? providerLabel(scope.provider) : scope.account}
        </span>
        <span className="text-muted-foreground">
          {' · '}
          {group === 'service' ? scope.account : capabilityLabel(scope.capability)}
        </span>
      </p>
    </div>
  );
}

export function Eligibility({ eligibility }: { eligibility: readonly RouteEligibility[] }) {
  if (eligibility.length === 0) return <span className="text-muted-foreground">—</span>;
  const blocked = eligibility.filter(({ eligible }) => !eligible);
  if (blocked.length === 0) return <span className="text-status-good text-xs">All eligible</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {blocked.map(({ operation, reason }) => (
        <Badge
          key={operation}
          variant="outline"
          title={scopeReasonInfo[reason].label}
          className="border-status-danger/30 text-status-danger px-1.5 text-[11px]"
        >
          {operation}
        </Badge>
      ))}
    </span>
  );
}

/** A missing number is a dash, never a zero that could be mistaken for data. */
export function Missing() {
  return <span className="text-muted-foreground">—</span>;
}

export function timestampLabel(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
