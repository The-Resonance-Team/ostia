'use client';

import Link from 'next/link';
import { ArrowUpRight, Database, Gauge, Layers3, Workflow, type LucideIcon } from 'lucide-react';
import { StatusPill, type StatusTone } from '@/components/status-pill';
import type { ProxyStatus } from '@/features/proxy/proxy-status';
import type { Provider, QuotaReport } from '@/lib/control-api';
import {
  capabilityLabel,
  LOW_HEADROOM_THRESHOLD,
  percentLabel,
  providerLabel,
} from '@/lib/operations-display';
import { headroomSummary, type ServiceRow, type SourceState } from '../model';

function stateValue(state: SourceState, value: string): string {
  if (state === 'loading') return 'Checking…';
  if (state === 'error') return 'Unavailable';
  return value;
}

export function StatusStrip({
  providers,
  providersState,
  rows,
  readinessState,
  quotas,
  quotasState,
  proxy,
  proxyPending,
}: {
  providers: Provider[];
  providersState: SourceState;
  rows: ServiceRow[];
  readinessState: SourceState;
  quotas: QuotaReport[];
  quotasState: SourceState;
  proxy: ProxyStatus | null;
  proxyPending: boolean;
}) {
  const configured = providers.filter((provider) => provider.configured).length;
  const active = rows.filter((row) => row.status !== 'disabled');
  const routable = rows.filter((row) => row.operations.some((item) => item.ready));
  const disabled = rows.length - active.length;
  const headroom = headroomSummary(quotas);
  const proxyLabel = proxyPending
    ? 'Checking'
    : !proxy
      ? 'Offline'
      : proxy.lastError
        ? 'Degraded'
        : 'Online';
  const proxyTone: StatusTone = proxyPending
    ? 'neutral'
    : !proxy
      ? 'danger'
      : proxy.lastError
        ? 'warning'
        : 'good';

  return (
    <section
      aria-label="System status"
      className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4"
    >
      <Cell
        icon={Layers3}
        label="Providers configured"
        value={stateValue(providersState, `${configured}/${providers.length}`)}
        hint={
          providersState !== 'ready'
            ? providersState === 'loading'
              ? 'Loading provider inventory'
              : 'Provider inventory did not load'
            : providers.length === 0
              ? 'No providers registered'
              : configured === providers.length
                ? 'Every provider has credentials'
                : `${providers.length - configured} without credentials`
        }
        tone={
          providersState === 'ready' && providers.length > 0 && configured === providers.length
            ? 'good'
            : 'neutral'
        }
      />
      <Cell
        icon={Workflow}
        label="Services with a route"
        value={stateValue(readinessState, `${routable.length}/${active.length}`)}
        hint={
          readinessState !== 'ready'
            ? readinessState === 'loading'
              ? 'Loading routing readiness'
              : 'Routing readiness did not load'
            : active.length === 0
              ? 'No service is active'
              : `${disabled} disabled · ${active.length} active`
        }
        tone={
          readinessState !== 'ready' || active.length === 0
            ? 'neutral'
            : routable.length === active.length
              ? 'good'
              : routable.length === 0
                ? 'danger'
                : 'warning'
        }
      />
      <Cell
        icon={Gauge}
        label="Lowest headroom"
        value={stateValue(
          quotasState,
          headroom.state === 'measured'
            ? percentLabel(headroom.percent)
            : headroom.state === 'unmeasured'
              ? 'Unmeasured'
              : 'No data',
        )}
        hint={
          quotasState !== 'ready'
            ? quotasState === 'loading'
              ? 'Loading quota reports'
              : 'Quota reports did not load'
            : headroom.state === 'measured'
              ? `${providerLabel(headroom.provider)} · ${capabilityLabel(headroom.capability)}`
              : headroom.state === 'unmeasured'
                ? `${headroom.count} quotas without a measurement`
                : 'No quota reports'
        }
        tone={
          quotasState !== 'ready' || headroom.state !== 'measured'
            ? 'neutral'
            : headroom.percent <= 0
              ? 'danger'
              : headroom.percent < LOW_HEADROOM_THRESHOLD
                ? 'warning'
                : 'good'
        }
        pill={
          quotasState === 'ready' && headroom.state === 'measured'
            ? headroom.percent <= 0
              ? 'Exhausted'
              : headroom.percent < LOW_HEADROOM_THRESHOLD
                ? 'Low'
                : 'Available'
            : undefined
        }
      />
      <Cell
        icon={Database}
        label="MySQL proxy"
        value={proxyLabel}
        hint={proxy?.lastError ?? proxy?.target ?? 'Metrics unavailable'}
        tone={proxyTone}
        pill={!proxyPending ? proxyLabel : undefined}
        href="/system#proxy"
      />
    </section>
  );
}

function Cell({
  icon: Icon,
  label,
  value,
  hint,
  tone,
  pill,
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint: string;
  tone: StatusTone;
  pill?: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        <Icon aria-hidden className="text-primary size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        {href && (
          <ArrowUpRight
            aria-hidden
            className="ms-auto hidden size-3 shrink-0 group-hover:text-primary sm:block"
          />
        )}
      </p>
      <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="truncate text-lg leading-tight font-semibold tracking-tight tabular-nums">
          {value}
        </span>
        {pill && <StatusPill tone={tone}>{pill}</StatusPill>}
      </p>
      <p className="text-muted-foreground mt-1 truncate text-[11px] leading-relaxed" title={hint}>
        {hint}
      </p>
    </>
  );
  const classes = 'group min-h-24 min-w-0 rounded-lg border bg-card p-3.5';
  return href ? (
    <Link href={href} className={`${classes} transition-colors hover:border-primary/45`}>
      {body}
    </Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}
