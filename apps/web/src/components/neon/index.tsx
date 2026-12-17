'use client';

import { useCallback, useState } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchNeonConnection,
  fetchNeonInventory,
  fetchNeonVerification,
  fetchSettings,
} from '@/lib/control-api';
import type { CredentialField, NeonVerification } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import { inventoryLabel, inventoryState, resourceMetadata, verificationTone } from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as NeonCredentialFields };
export { inventoryLabel, inventoryState, resourceMetadata, verificationTone } from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  rejected: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Neon workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function NeonWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'neon' && (account === undefined || field.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Neon credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return <NeonWorkspaceLayout account={account} fields={resource.data.fields} onChanged={reload} />;
}

/**
 * The Neon workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the Account scope, a bounded verify and the project inventory beside it.
 */
export function NeonWorkspaceLayout({
  account,
  fields,
  onChanged,
}: {
  account?: string;
  fields: readonly CredentialField[];
  onChanged: () => void;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Neon credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use a Neon API key scoped to the projects or organization you want to manage.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <NeonConnectionPanel account={account} />
            <NeonInventoryPanel account={account} />
          </>
        )}
        <NeonActionsPanel />
      </div>
    </div>
  );
}

/** The Account scope, with a bounded verify on demand. */
export function NeonConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchNeonConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<NeonVerification>();
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      setVerification(await fetchNeonVerification(account));
    } catch (error) {
      setVerification({
        state: 'unavailable',
        message: error instanceof Error ? error.message : 'Neon could not be checked',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connection</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading Neon scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            {resource.data.accounts
              .filter((entry) => entry.account === account)
              .map((entry) => (
                <p key={entry.account} className="text-muted-foreground text-xs">
                  scope: project {entry.scope.projectId ?? 'any'} · organization{' '}
                  {entry.scope.organizationId ?? 'any'}
                </p>
              ))}
            {resource.data.accounts.every((entry) => entry.account !== account) && (
              <p className="text-muted-foreground text-xs">
                No stored Neon scope for this account.
              </p>
            )}
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void verify()}>
            {busy ? 'Verifying…' : 'Verify'}
          </Button>
          {verification !== undefined && (
            <Badge variant="outline" className={toneClass[verificationTone(verification)]}>
              {verification.state}
            </Badge>
          )}
        </div>
        {verification !== undefined && (
          <p className="text-muted-foreground text-xs">{verification.message}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** The projects of one Account, page by page. */
export function NeonInventoryPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchNeonInventory(account, signal), [account]);
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Projects</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading projects" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
              <span className="text-sm">{inventoryLabel(resource.data)}</span>
            </div>
            {resource.data.warnings.map((warning) => (
              <p key={warning} className="text-destructive text-xs">
                {warning}
              </p>
            ))}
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

/** What the Neon actions really serve; query and execute stay disabled. */
export function NeonActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant="secondary">list-branches</Badge>
        <p className="text-muted-foreground text-xs">
          Query and execute are configuration-only: Control has no verified SQL execution contract,
          so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
