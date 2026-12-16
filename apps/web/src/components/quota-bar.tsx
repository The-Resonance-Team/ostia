import { StatusPill, statusText, type StatusTone } from '@/components/status-pill';
import type { QuotaReport } from '@/lib/control-api';
import { percentLabel, quotaLabels, quotaState, type QuotaState } from '@/lib/operations-display';
import { cn } from '@/lib/utils';

export const quotaTones: Record<QuotaState, StatusTone> = {
  available: 'good',
  low: 'warning',
  exhausted: 'danger',
  unknown: 'neutral',
  missing: 'neutral',
};

export function QuotaBar({ report, label }: { report?: QuotaReport; label: string }) {
  const state = quotaState(report);
  const value = state === 'unknown' ? null : (report?.headroomPercent ?? null);
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{label}</span>
        <span className="shrink-0 tabular-nums">
          <QuotaBadge report={report} labelState />
        </span>
      </div>
      <div
        className={cn(
          'bg-muted h-1.5 overflow-hidden rounded-full',
          value === null && 'quota-unknown',
        )}
        {...(value === null
          ? { 'aria-hidden': true }
          : {
              role: 'meter',
              'aria-label': `${label} headroom`,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': value,
              'aria-valuetext': `${percentLabel(value)} headroom, ${quotaLabels[state]}`,
            })}
      >
        {value !== null && (
          <svg
            aria-hidden
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className={cn('block h-full w-full', statusText[quotaTones[state]])}
          >
            <rect width={value} height={6} fill="currentColor" />
          </svg>
        )}
      </div>
      {report?.usage && (
        <div className="text-muted-foreground flex flex-wrap justify-between gap-x-3 text-xs tabular-nums">
          <span>
            {report.usage.used.toLocaleString()} / {report.usage.limit.toLocaleString()} calls used
          </span>
          <span>{report.usage.remaining.toLocaleString()} remaining</span>
        </div>
      )}
    </div>
  );
}

export function QuotaBadge({
  report,
  labelState = false,
}: {
  report?: QuotaReport;
  labelState?: boolean;
}) {
  const state = quotaState(report);
  const percent = report?.headroomPercent;
  return (
    <StatusPill tone={quotaTones[state]}>
      {percent == null || state === 'unknown'
        ? quotaLabels[state]
        : `${percentLabel(percent)}${labelState ? ` · ${quotaLabels[state]}` : ''}`}
    </StatusPill>
  );
}
