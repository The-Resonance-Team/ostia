import type { AnalyticsSummary } from '@ostia/contracts';
import { StatusPill } from '@/components/status-pill';
import { scopeStatusInfo } from '@/lib/operations-display';

const statuses = ['ready', 'blocked', 'unmeasured'] as const;

/** The row-state counts and the selected time range, inline with the filters. */
export function ScopeSummary({
  summary,
  rangeLabel,
}: {
  summary: AnalyticsSummary;
  rangeLabel: string;
}) {
  return (
    <section aria-label="Scope summary" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {statuses.map((status) => (
        <span key={status} className="inline-flex items-center gap-1.5">
          <StatusPill tone={scopeStatusInfo[status].tone} className="px-1.5 text-[10px] leading-3">
            {scopeStatusInfo[status].label}
          </StatusPill>
          <span className="text-xs font-semibold tabular-nums">{summary[status]}</span>
        </span>
      ))}
      <span className="text-muted-foreground text-xs">
        Measured {summary.measured}/{summary.total} · {rangeLabel}
      </span>
    </section>
  );
}
