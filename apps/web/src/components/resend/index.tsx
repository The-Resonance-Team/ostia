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
import { balancedEmailFlow, emailLabel, emailState, emailWindows, gateLabel } from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as ResendCredentialFields };
export { balancedEmailFlow, emailLabel, emailState, emailWindows, gateLabel } from './model';

/**
 * The Resend workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function ResendWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [settings, catalog, quotas] = await Promise.all([
        fetchSettings(signal),
        fetchFlowCatalog(signal).catch(() => undefined),
        fetchQuotas('notifications', signal).catch(() => []),
      ]);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'resend' && (account === undefined || field.account === account),
        ),
        flow: balancedEmailFlow(catalog),
        quota: quotas.find(
          (entry) =>
            entry.provider === 'resend' && (account === undefined || entry.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Resend credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <ResendWorkspaceLayout
      account={account}
      fields={resource.data.fields}
      flow={resource.data.flow}
      quota={resource.data.quota}
      onChanged={reload}
    />
  );
}

/**
 * The Resend workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the domains read, the measured daily/monthly windows and the balanced Flow
 * gate beside it.
 */
export function ResendWorkspaceLayout({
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
          <CardTitle>Resend credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use a Resend key with domain read access. Set the sender and recipient when enabling
            email delivery.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && <ResendDomainsPanel account={account} />}
        <ResendAllowancePanel quota={quota} />
        <ResendFlowPanel flow={flow} />
      </div>
    </div>
  );
}

/** The sending domains one key can read. */
export function ResendDomainsPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchInventory({ provider: 'resend', capability: 'notifications', account }, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Domains</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading domains" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (resource.data.resources.length === 0 ? (
            <p className="text-muted-foreground text-xs">No sending domain is readable.</p>
          ) : (
            resource.data.resources.map((entry) => (
              <div key={entry.id} className="text-muted-foreground text-xs">
                <p className="text-foreground text-sm">{entry.name ?? entry.id}</p>
                {Object.entries(entry.metadata ?? {}).map(([key, value]) => (
                  <p key={key}>
                    {key}: {String(value)}
                  </p>
                ))}
              </div>
            ))
          ))}
        {resource.status === 'ready' &&
          resource.data.warnings?.map((warning) => (
            <p key={warning} className="text-destructive text-xs">
              {warning}
            </p>
          ))}
      </CardContent>
    </Card>
  );
}

/** The measured daily and monthly email windows. */
export function ResendAllowancePanel({ quota }: { quota?: QuotaReport }) {
  const state = emailState(quota);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Email allowance</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
          <span className="text-sm">{emailLabel(quota)}</span>
        </div>
        {emailWindows(quota).map((window) => (
          <p key={window.metric} className="text-muted-foreground text-xs">
            {window.metric}: {window.remaining} of {window.limit} left
            {window.windowEndsAt ? ` · resets ${window.windowEndsAt}` : ''}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

/** The balanced email Flow, kept disabled until its gate. */
export function ResendFlowPanel({ flow }: { flow?: FlowDefinition }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Balanced email Flow</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant={flow?.status === 'enabled' ? 'secondary' : 'outline'}>
          {flow?.status ?? 'unavailable'}
        </Badge>
        <p className="text-muted-foreground text-xs">{gateLabel(flow)}</p>
      </CardContent>
    </Card>
  );
}
