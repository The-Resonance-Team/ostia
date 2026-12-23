'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ProviderLogo } from '@/components/provider-logo';
import { quotaTones } from '@/components/quota-bar';
import { StatusPill, statusText } from '@/components/status-pill';
import {
  capabilityLabel,
  LOW_HEADROOM_THRESHOLD,
  percentLabel,
  providerLabel,
  quotaLabels,
  scopeReasonInfo,
} from '@/lib/operations-display';
import { cn } from '@/lib/utils';
import {
  accountLabel,
  historyHref,
  periodLines,
  remaining,
  rowReason,
  rowUnknown,
  windowLines,
  type QuotaRow,
} from './model';

const operationLabels = { notify: 'Notify', act: 'Act', create: 'Create', destroy: 'Destroy' };

export function moment(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function Status({ row }: { row: QuotaRow }) {
  const reason = rowReason(row);
  return (
    <div className="max-w-44 space-y-1">
      <StatusPill tone={quotaTones[row.state]}>{quotaLabels[row.state]}</StatusPill>
      {reason && reason !== 'ready' && (
        <span className="text-muted-foreground block text-xs">{scopeReasonInfo[reason].label}</span>
      )}
      {row.state === 'unknown' && !reason && (
        <span className="text-muted-foreground block text-xs">Reason unavailable</span>
      )}
      {row.report?.configured && !!row.report.eligibility?.length && (
        <ul aria-label="Routing eligibility" className="space-y-0.5 text-xs text-muted-foreground">
          {row.report.eligibility.map(({ operation, eligible, reason: routeReason }) => (
            <li key={operation} title={scopeReasonInfo[routeReason].detail}>
              {operationLabels[operation]} · {eligible ? 'Ready' : 'Blocked'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Period({ row }: { row: QuotaRow }) {
  const lines = periodLines(row.report);
  if (!lines.length) return <span className="text-muted-foreground text-xs">No measurement</span>;
  return (
    <div className="space-y-0.5 text-xs">
      {lines.map(({ key, label, endsAt }) => (
        <div key={key}>
          <span className="font-medium">{label}</span>
          {endsAt ? <> · resets {moment(endsAt)}</> : <> · no reset</>}
        </div>
      ))}
    </div>
  );
}

/** Bar tone from the line's own headroom, not the row's aggregate state. */
function barTone(percent: number | null): keyof typeof statusText {
  if (percent === null) return 'neutral';
  if (percent <= 0) return 'danger';
  return percent < LOW_HEADROOM_THRESHOLD ? 'warning' : 'good';
}

function HeadroomBar({ percent }: { percent: number | null }) {
  return (
    <span className="bg-muted h-1.5 w-16 shrink-0 overflow-hidden rounded-full" aria-hidden>
      {percent !== null && (
        <span
          className={cn('block h-full bg-current', statusText[barTone(percent)])}
          style={{ width: `${Math.max(percent, 2)}%` }}
        />
      )}
    </span>
  );
}

export function Remaining({ row }: { row: QuotaRow }) {
  if (rowUnknown(row) || row.report?.headroomPercent == null)
    return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex items-center gap-2">
      <HeadroomBar percent={row.report.headroomPercent} />
      <span className="tabular-nums">{remaining(row.report)}</span>
    </div>
  );
}

/**
 * The merged Remaining / reset column: every measured window gets its quota
 * line, not just the first one. A scope with no measurement says so once.
 */
export function RemainingReset({ row }: { row: QuotaRow }) {
  const windows = windowLines(row.report);
  if (windows.length) {
    return (
      <div className="space-y-1.5">
        {windows.map((window) => (
          <div key={window.key} className="space-y-0.5">
            <p className="text-xs">
              <span className="font-medium">{window.label}</span>
              {window.endsAt ? <> · resets {moment(window.endsAt)}</> : <> · no reset</>}
            </p>
            {window.metrics.map((metric) => (
              <p key={metric.key} className="flex items-center gap-2 text-xs tabular-nums">
                <HeadroomBar percent={metric.percent} />
                <span>
                  {metric.metric.replaceAll('-', ' ')} · {metric.remaining.toLocaleString()}{' '}
                  {metric.unit} · {metric.percent === null ? '—' : percentLabel(metric.percent)}
                </span>
              </p>
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (row.report?.usage) {
    return (
      <div className="space-y-0.5">
        <Remaining row={row} />
        <p className="text-muted-foreground text-xs">No reset window reported</p>
      </div>
    );
  }
  return (
    <p
      className="text-muted-foreground flex items-center gap-1.5 text-xs"
      title="The Provider has not reported an allowance for this scope yet."
    >
      <span aria-hidden>—</span> No measurement
    </p>
  );
}

export function ProviderAccount({ row }: { row: QuotaRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <ProviderLogo provider={row.provider} compact />
      <span className="min-w-0">
        <span className="block font-medium">{providerLabel(row.provider)}</span>
        <span className="text-muted-foreground block text-xs break-words">{accountLabel(row)}</span>
      </span>
    </div>
  );
}

export function HistoryLink({ row, children }: { row: QuotaRow; children: ReactNode }) {
  return (
    <Link
      href={historyHref(row)}
      className="rounded-sm after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {children}
      {/* The visible text is the Provider and Account; the name extends it
          instead of replacing it, so it still contains what is on screen. */}
      <span className="sr-only"> {capabilityLabel(row.capability)} history</span>
    </Link>
  );
}
