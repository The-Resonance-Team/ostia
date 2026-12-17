'use client';

import { useCallback } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchFlowCatalog } from '@/lib/flow-api';
import { fetchInventory, fetchSettings } from '@/lib/control-api';
import type { CredentialField, FlowDefinition } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import { creditLabel, creditState, creditTone, resourceMetadata } from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as FirecrawlCredentialFields };
export { creditLabel, creditState, creditTone, resourceMetadata } from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  low: 'border-amber-500/40 text-amber-600',
  exhausted: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Firecrawl workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function FirecrawlWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [settings, catalog] = await Promise.all([
        fetchSettings(signal),
        fetchFlowCatalog(signal).catch(() => undefined),
      ]);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'firecrawl' && (account === undefined || field.account === account),
        ),
        flow: catalog?.flows.find(({ id }) => id === 'firecrawl.search.balanced-control'),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Firecrawl credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <FirecrawlWorkspaceLayout
      account={account}
      fields={resource.data.fields}
      flow={resource.data.flow}
      onChanged={reload}
    />
  );
}

/**
 * The Firecrawl workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the measured team credits, the conservative pool statement and the balanced
 * grant beside it.
 */
export function FirecrawlWorkspaceLayout({
  account,
  fields,
  flow,
  onChanged,
}: {
  account?: string;
  fields: readonly CredentialField[];
  flow?: FlowDefinition;
  onChanged: () => void;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Firecrawl credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            The API key reads the team&apos;s credit usage and runs web searches. One key is one
            Account.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && <FirecrawlCreditsPanel account={account} />}
        <FirecrawlPoolPanel />
        <FirecrawlGrantPanel flow={flow} />
      </div>
    </div>
  );
}

/** The team credits as the inventory reports them. */
export function FirecrawlCreditsPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchInventory({ provider: 'firecrawl', capability: 'search', account }, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team credits</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading credits" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={toneClass[creditTone(resource.data)]}>
                {creditState(resource.data)}
              </Badge>
              <span className="text-sm">{creditLabel(resource.data)}</span>
            </div>
            {resource.data.resources.map((entry) => (
              <div key={entry.id} className="text-muted-foreground text-xs">
                <p className="text-foreground text-sm">{entry.name ?? entry.id}</p>
                {resourceMetadata(entry).map(([key, value]) => (
                  <p key={key}>
                    {key}: {value}
                  </p>
                ))}
              </div>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The conservative pool statement.
 *
 * Firecrawl's credit answer carries no verified team identity, so every
 * credential is treated as spending one pool until upstream proves otherwise.
 */
export function FirecrawlPoolPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Credit pool</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant="outline">shared</Badge>
        <p className="text-muted-foreground text-xs">
          Firecrawl credit usage carries no verified team identity, so every credential shares one
          conservative pool. A separate pool needs upstream evidence, never a guess.
        </p>
      </CardContent>
    </Card>
  );
}

/** The balanced Direct grant: one Provider, service and operation. */
export function FirecrawlGrantPanel({ flow }: { flow?: FlowDefinition }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Search grant</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant={flow?.status === 'enabled' ? 'secondary' : 'outline'}>
          {flow?.status ?? 'unavailable'}
        </Badge>
        <p className="text-muted-foreground text-xs">
          firecrawl.search.balanced-control keeps one provider, service and operation: search-web.{' '}
          {flow?.reason ?? ''}
        </p>
      </CardContent>
    </Card>
  );
}
