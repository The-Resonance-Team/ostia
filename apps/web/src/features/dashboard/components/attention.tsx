'use client';

import Link from 'next/link';
import { ArrowUpRight, ChevronDown, CircleCheck, TriangleAlert } from 'lucide-react';
import type { RoutingReadiness } from '@ostia/contracts';
import { StatusPill, statusText, type StatusTone } from '@/components/status-pill';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { ProxyStatus } from '@/features/proxy/proxy-status';
import type { ApiResource } from '@/hooks/use-api-resource';
import type { AttentionGroup, AttentionReason } from '../attention-model';
import { LoadError, StaleNote } from './resource-note';

const severity: Record<StatusTone, string> = {
  danger: 'Action needed',
  warning: 'Review',
  neutral: 'Monitor',
  good: 'Clear',
  primary: 'Info',
};

function actionLabel(reason: AttentionReason): string {
  if (reason === 'no-credentials') return 'Configure';
  if (reason === 'no-verified-allowance') return 'Check quota';
  if (reason === 'allowance-exhausted' || reason === 'low-allowance') return 'Open quotas';
  if (reason === 'free-allowance-guard' || reason === 'outside-pin') return 'Open routing';
  return 'Open system health';
}

/** One root cause per group, expanded inline - never a scroll area inside a scroll area. */
export function NeedsAttention({
  groups,
  readiness,
  proxy,
  onRetry,
}: {
  groups: AttentionGroup[];
  readiness: ApiResource<RoutingReadiness[]>;
  proxy: ApiResource<ProxyStatus | null>;
  onRetry: () => void;
}) {
  const checking = readiness.status === 'loading' || proxy.status === 'loading';
  const partial =
    readiness.status === 'error' ||
    proxy.status === 'error' ||
    (proxy.status === 'ready' && proxy.data === null);

  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <TriangleAlert className="text-status-warning size-4" aria-hidden /> Needs attention
          </CardTitle>
          <CardDescription>
            One entry per root cause, with every affected operation inside.
          </CardDescription>
        </div>
        <StatusPill
          tone={groups.length ? 'warning' : checking ? 'neutral' : partial ? 'neutral' : 'good'}
        >
          {groups.length
            ? `${groups.length} to review`
            : checking
              ? 'Checking'
              : partial
                ? 'Partial data'
                : 'Clear'}
        </StatusPill>
      </CardHeader>
      <CardContent className="space-y-2">
        <StaleNote resource={readiness} onRetry={onRetry} />
        <StaleNote resource={proxy} onRetry={onRetry} />
        <LoadError
          resource={readiness}
          onRetry={onRetry}
          title="Could not load routing readiness"
        />
        {groups.length ? (
          <ul className="divide-y rounded-lg border">
            {groups.map((group) => (
              <li key={group.key}>
                <Collapsible className="group/collapsible">
                  <div className="flex items-start gap-2 px-3 py-2.5">
                    <CollapsibleTrigger className="group flex min-w-0 grow items-start gap-2 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2">
                      <StatusPill tone={group.tone}>{severity[group.tone]}</StatusPill>
                      <span className="min-w-0 grow">
                        <span className="block text-sm font-medium break-words">{group.title}</span>
                        <span className="text-muted-foreground block text-xs">{group.summary}</span>
                      </span>
                      <ChevronDown
                        aria-hidden
                        className="text-muted-foreground mt-1 size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                      />
                    </CollapsibleTrigger>
                    <Link
                      href={group.href}
                      className="text-primary shrink-0 text-xs font-medium hover:underline"
                    >
                      {actionLabel(group.reason)}
                    </Link>
                  </div>
                  <CollapsibleContent>
                    <ul className="space-y-0.5 px-3 pb-3">
                      {group.items.map((item) => (
                        <li key={item.key}>
                          <Link
                            href={item.href}
                            className="hover:bg-muted/60 flex items-center gap-2 rounded-md px-2 py-1.5 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                          >
                            <span
                              aria-hidden
                              className={`size-1.5 shrink-0 rounded-full bg-current ${statusText[item.tone]}`}
                            />
                            <span className="min-w-0 grow text-sm">
                              <span className="font-medium">{item.label}</span>{' '}
                              <span className="text-muted-foreground text-xs">{item.detail}</span>
                            </span>
                            <ArrowUpRight
                              aria-hidden
                              className="text-muted-foreground size-3.5 shrink-0"
                            />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              </li>
            ))}
          </ul>
        ) : checking ? (
          <p role="status" className="text-muted-foreground text-sm">
            Checking current conditions…
          </p>
        ) : (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <CircleCheck className="size-4" aria-hidden />
            {partial ? 'No issues found in the available data.' : 'No urgent conditions detected.'}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
