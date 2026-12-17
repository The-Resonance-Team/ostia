'use client';

import { useCallback } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchFlowCatalog } from '@/lib/flow-api';
import { fetchInventory, fetchQuotas, fetchSettings } from '@/lib/control-api';
import type { CredentialField, FlowDefinition, QuotaReport } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import {
  ledgerNote,
  teamspaceMetadata,
  teamspaceNames,
  usageLabel,
  usageState,
  windowLabel,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as Context7CredentialFields };
export {
  ledgerNote,
  teamspaceMetadata,
  teamspaceNames,
  usageLabel,
  usageState,
  windowLabel,
} from './model';

/**
 * The Context7 workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function Context7Workspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [settings, catalog, quotas] = await Promise.all([
        fetchSettings(signal),
        fetchFlowCatalog(signal).catch(() => undefined),
        fetchQuotas('ai', signal).catch(() => []),
      ]);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'context7' && (account === undefined || field.account === account),
        ),
        flow: catalog?.flows.find(({ id }) => id === 'context7.documentation.balanced-control'),
        quota: quotas.find(
          (entry) =>
            entry.provider === 'context7' && (account === undefined || entry.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Context7 credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <Context7WorkspaceLayout
      account={account}
      fields={resource.data.fields}
      flow={resource.data.flow}
      quota={resource.data.quota}
      onChanged={reload}
    />
  );
}

/**
 * The Context7 workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the teamspace inventory, the shared ledger statement and the allowance.
 */
export function Context7WorkspaceLayout({
  account,
  fields,
  flow,
  quota,
  onChanged,
}: {
  account?: string;
  fields: readonly CredentialField[];
  flow?: FlowDefinition;
  quota?: QuotaReport;
  onChanged: () => void;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Context7 credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use a key from the Context7 teamspace you want to connect. Two keys in one teamspace
            spend the same allowance.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && <Context7TeamspacesPanel account={account} />}
        <Context7AllowancePanel quota={quota} />
        <Context7LedgerPanel />
        <Context7GrantPanel flow={flow} />
      </div>
    </div>
  );
}

/** The teamspaces one key can read. */
export function Context7TeamspacesPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchInventory({ provider: 'context7', capability: 'ai', account }, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Teamspaces</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading teamspaces" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <p className="text-muted-foreground text-xs">
              {ledgerNote(teamspaceNames(resource.data))}
            </p>
            {resource.data.resources.map((entry, index) => (
              <div key={entry.id} className="text-muted-foreground text-xs">
                <p className="text-foreground text-sm">{entry.name ?? entry.id}</p>
                {teamspaceMetadata(resource.data)[index]?.map(([key, value]) => (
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

/** The monthly request allowance for the selected Account. */
export function Context7AllowancePanel({ quota }: { quota?: QuotaReport }) {
  const state = usageState(quota);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Allowance</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
          <span className="text-sm">{usageLabel(quota)}</span>
        </div>
        {windowLabel(quota) && (
          <p className="text-muted-foreground text-xs">Window ends {windowLabel(quota)}</p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The ledger statement.
 *
 * Context7 scopes its allowance by teamspace, not by token. The teamspace
 * list above names the verified entitlements, so this panel states the rule
 * instead of guessing them from an empty prop.
 */
export function Context7LedgerPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Shared ledger</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant="outline">per teamspace</Badge>
        <p className="text-muted-foreground text-xs">
          A Context7 allowance belongs to the verified teamspace, so every credential that resolves
          to one teamspace shares one allowance ledger.
        </p>
      </CardContent>
    </Card>
  );
}

/** The balanced Direct grant: one Provider, service and operation. */
export function Context7GrantPanel({ flow }: { flow?: FlowDefinition }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Documentation grant</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant={flow?.status === 'enabled' ? 'secondary' : 'outline'}>
          {flow?.status ?? 'unavailable'}
        </Badge>
        <p className="text-muted-foreground text-xs">
          context7.documentation.balanced-control keeps one provider, service and operation:
          search-documentation. {flow?.reason ?? ''}
        </p>
      </CardContent>
    </Card>
  );
}
