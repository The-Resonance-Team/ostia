'use client';

import { useCallback } from 'react';
import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { StatusPill } from '@/components/status-pill';
import { getProxyStatus } from '@/features/proxy/proxy-status';
import { useApiResource, type ApiResource } from '@/hooks/use-api-resource';
import {
  fetchDecisions,
  fetchPin,
  fetchProviders,
  fetchQuotas,
  fetchRoutingReadiness,
} from '@/lib/control-api';
import { BetaNotice } from '@/features/beta/beta-notice';
import { NeedsAttention } from './components/attention';
import { RecentDecisions } from './components/recent-decisions';
import { ServicesTable } from './components/services-table';
import { SetupPanel } from './components/setup-panel';
import { StatusStrip } from './components/status-strip';
import { attentionGroups } from './attention-model';
import { serviceRows, type SourceState } from './model';

/** Ready data, stale data from a failed refresh, or the fallback. */
function value<T>(resource: ApiResource<T>, fallback: T): T {
  if (resource.status === 'ready') return resource.data;
  if (resource.status === 'error' && resource.previous !== undefined) return resource.previous;
  return fallback;
}

function stateOf<T>(resource: ApiResource<T>): SourceState {
  if (resource.status === 'loading') return 'loading';
  if (resource.status === 'ready') return 'ready';
  return resource.previous !== undefined ? 'ready' : 'error';
}

function stampOf(resource: ApiResource<unknown>): number {
  if (resource.status === 'ready') return resource.updatedAt;
  if (resource.status === 'error') return resource.updatedAt ?? 0;
  return 0;
}

export function Dashboard() {
  const loadQuotas = useCallback((signal: AbortSignal) => fetchQuotas(undefined, signal), []);
  const loadDecisions = useCallback((signal: AbortSignal) => fetchDecisions(5, signal), []);
  const providers = useApiResource(fetchProviders);
  const quotas = useApiResource(loadQuotas);
  const decisions = useApiResource(loadDecisions);
  const pin = useApiResource(fetchPin);
  const proxy = useApiResource(getProxyStatus);
  const readiness = useApiResource(fetchRoutingReadiness);
  const sources = [providers, quotas, decisions, pin, proxy, readiness];
  const pending = sources.some((source) => source.pending);
  const updatedAt = Math.max(...sources.map((source) => stampOf(source.resource)));
  const stale = sources.some(
    (source) => source.resource.status === 'error' && source.resource.previous !== undefined,
  );
  const failed = sources.some((source) => source.resource.status === 'error');

  const providerRows = value(providers.resource, []);
  const quotaRows = value(quotas.resource, []);
  const readinessRows = value(readiness.resource, []);
  const pinState = value(pin.resource, { provider: null });
  const proxyStatus = value(proxy.resource, null);

  const rows = serviceRows(providerRows, readinessRows, quotaRows);
  const relevantQuotas = quotaRows.filter((report) =>
    providerRows.some(
      (provider) =>
        provider.name === report.provider && provider.capabilities.includes(report.capability),
    ),
  );
  const groups = attentionGroups({
    readiness: readinessRows,
    providers: providerRows,
    quotas: quotaRows,
    proxy: proxyStatus,
    proxyPending: proxy.resource.status === 'loading',
  });
  const setup =
    stateOf(providers.resource) === 'ready' &&
    providerRows.every((provider) => !provider.configured);

  const readinessState = stateOf(readiness.resource);

  function refresh() {
    sources.forEach((source) => source.reload());
  }

  return (
    <>
      <ControlHeader section="Overview" />
      <Main className="space-y-5">
        <PageHeading
          title="Overview"
          description="See what needs attention across providers, quotas, and the MySQL proxy."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs" role="status">
                {updatedAt ? (
                  <>
                    Updated{' '}
                    <time dateTime={new Date(updatedAt).toISOString()}>
                      {new Date(updatedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </>
                ) : (
                  'Not loaded yet'
                )}
              </span>
              {stale && <StatusPill tone="warning">Stale data</StatusPill>}
              {failed && !stale && <StatusPill tone="danger">API error</StatusPill>}
              <Button variant="outline" onClick={refresh} disabled={pending}>
                <RotateCw className={pending ? 'animate-spin' : undefined} /> Refresh
              </Button>
            </div>
          }
        />
        <StatusStrip
          providers={providerRows}
          providersState={stateOf(providers.resource)}
          rows={rows}
          readinessState={readinessState}
          quotas={relevantQuotas}
          quotasState={stateOf(quotas.resource)}
          proxy={proxyStatus}
          proxyPending={proxy.resource.status === 'loading'}
        />
        <BetaNotice />
        {setup ? (
          <SetupPanel />
        ) : (
          <>
            <NeedsAttention
              groups={groups}
              readiness={readiness.resource}
              proxy={proxy.resource}
              onRetry={() => {
                readiness.reload();
                proxy.reload();
              }}
            />
            <ServicesTable
              rows={rows}
              pin={pinState}
              policyState={stateOf(pin.resource)}
              providers={providers.resource}
              readiness={readiness.resource}
              onRetry={() => {
                providers.reload();
                readiness.reload();
              }}
            />
            <RecentDecisions decisions={decisions.resource} onRetry={decisions.reload} />
          </>
        )}
      </Main>
    </>
  );
}
