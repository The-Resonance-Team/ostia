'use client';

import { Activity, ArrowDown, Database, Network, RefreshCw, Server } from 'lucide-react';
import type { HealthSignal } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { StatusPill, type StatusTone } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchDiagnostics } from '@/lib/control-api';

const componentInfo = {
  api: { label: 'Control API', icon: Server },
  state: { label: 'Durable state', icon: Database },
  proxy: { label: 'MySQL proxy', icon: Network },
  upstream: { label: 'MySQL upstream', icon: Database },
};

const tones: Record<HealthSignal['status'], StatusTone> = {
  operational: 'good',
  degraded: 'warning',
  unavailable: 'danger',
  unknown: 'neutral',
};

export function SystemHealth() {
  const { resource, reload } = useApiResource(fetchDiagnostics);
  return (
    <>
      <ControlHeader section="System health" />
      <Main className="space-y-5">
        <PageHeading
          title="System health"
          description="Check which service in the Control and database path needs attention."
          actions={
            <Button variant="outline" disabled={resource.status === 'loading'} onClick={reload}>
              <RefreshCw /> Check now
            </Button>
          }
        />
        {resource.status === 'loading' && <ApiLoadingState label="Checking services" />}
        {resource.status === 'error' && (
          <ApiErrorState
            title="Diagnostics unavailable"
            message={resource.message}
            onRetry={reload}
          />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
              {resource.data.current.map((entry) => (
                <HealthCard key={entry.component} entry={entry} />
              ))}
            </div>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="text-primary size-4" /> Recent checks
                </CardTitle>
                <CardDescription>
                  Recorded status changes and periodic observations when diagnostics runs.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {resource.data.history.length ? (
                  <ol className="divide-y rounded-lg border">
                    {resource.data.history.map((entry) => (
                      <li
                        key={`${entry.component}:${entry.checkedAt}`}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            {componentInfo[entry.component].label}
                          </p>
                          <p className="text-muted-foreground text-xs">{entry.summary}</p>
                        </div>
                        <StatusPill tone={tones[entry.status]} className="capitalize">
                          {entry.status}
                        </StatusPill>
                        <time
                          dateTime={entry.checkedAt}
                          className="text-muted-foreground flex items-center gap-1 text-xs"
                        >
                          <ArrowDown className="size-3" aria-hidden />
                          {new Date(entry.checkedAt).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState
                    title="Check history unavailable"
                    description="Current checks are listed above."
                  />
                )}
              </CardContent>
            </Card>
          </>
        )}
      </Main>
    </>
  );
}

function HealthCard({ entry }: { entry: HealthSignal }) {
  const { label, icon: Icon } = componentInfo[entry.component];
  return (
    <Card id={entry.component} className="scroll-mt-20 gap-4">
      <CardHeader className="space-y-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Icon className="text-primary size-4" />
          {label}
        </CardTitle>
        <StatusPill tone={tones[entry.status]} className="capitalize">
          {entry.status}
        </StatusPill>
      </CardHeader>
      <CardContent className="text-muted-foreground mt-auto space-y-2 text-sm">
        <p>{entry.summary}</p>
        <time className="block text-xs" dateTime={entry.checkedAt}>
          Checked {new Date(entry.checkedAt).toLocaleTimeString()}
        </time>
      </CardContent>
    </Card>
  );
}
