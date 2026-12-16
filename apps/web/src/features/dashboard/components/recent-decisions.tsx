'use client';

import { History } from 'lucide-react';
import { EmptyState } from '@/components/api-state';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { ApiResource } from '@/hooks/use-api-resource';
import type { RoutingDecision } from '@/lib/control-api';
import { capabilityLabel, decisionReasons, providerLabel } from '@/lib/operations-display';
import { LoadError, StaleNote } from './resource-note';

/** The latest routing outcomes. */
export function RecentDecisions({
  decisions,
  onRetry,
}: {
  decisions: ApiResource<RoutingDecision[]>;
  onRetry: () => void;
}) {
  const rows =
    decisions.status === 'ready'
      ? decisions.data
      : decisions.status === 'error'
        ? (decisions.previous ?? [])
        : [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2">
            <History className="text-primary size-4" aria-hidden /> Recent decisions
          </CardTitle>
          <CardDescription>Latest routing outcomes</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <StaleNote resource={decisions} onRetry={onRetry} />
        <LoadError resource={decisions} onRetry={onRetry} title="Could not load decisions" />
        {rows.length === 0 ? (
          <EmptyState
            title="No decisions yet"
            description="Routing decisions appear here after the Control API handles a request."
          />
        ) : (
          <ul className="divide-y">
            {rows.map((decision) => (
              <li
                key={decision.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {decision.provider && <ProviderLogo provider={decision.provider} compact />}
                  <div className="min-w-0">
                    <span className="text-sm font-medium">
                      {decision.provider
                        ? providerLabel(decision.provider)
                        : 'No provider selected'}
                    </span>
                    <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                      {capabilityLabel(decision.capability)}
                      {decision.account ? ` · ${decision.account}` : ''} ·{' '}
                      {decisionReasons[decision.reason]}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <time
                    className="text-muted-foreground text-xs tabular-nums"
                    dateTime={decision.createdAt}
                    title={new Date(decision.createdAt).toLocaleString()}
                  >
                    {new Date(decision.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                  <StatusPill tone={decision.outcome === 'sent' ? 'good' : 'danger'}>
                    {decision.outcome === 'sent' ? 'Succeeded' : 'Failed'}
                  </StatusPill>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
