'use client';

import { useCallback, useState } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchAtlasConnection,
  fetchAtlasInventory,
  fetchAtlasVerification,
  fetchSettings,
} from '@/lib/control-api';
import type { AtlasVerification, CredentialField } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  unavailableProjects,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as AtlasCredentialFields };
export {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  unavailableProjects,
  verificationTone,
} from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  rejected: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The MongoDB Atlas workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function AtlasWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'mongodb-atlas' &&
            (account === undefined || field.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Atlas credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <AtlasWorkspaceLayout account={account} fields={resource.data.fields} onChanged={reload} />
  );
}

/**
 * The Atlas workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the Account scope, a bounded Digest verify and the per-project cluster
 * inventory beside it.
 */
export function AtlasWorkspaceLayout({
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
          <CardTitle>MongoDB Atlas credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use an Atlas public and private API key pair with read access to the target projects.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <AtlasConnectionPanel account={account} />
            <AtlasInventoryPanel account={account} />
          </>
        )}
        <AtlasActionsPanel />
      </div>
    </div>
  );
}

/** The Account scope, with a bounded Digest verify on demand. */
export function AtlasConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchAtlasConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<AtlasVerification>();
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      setVerification(await fetchAtlasVerification(account));
    } catch (error) {
      setVerification({
        state: 'unavailable',
        message: error instanceof Error ? error.message : 'Atlas could not be checked',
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
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading Atlas scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          resource.data.accounts
            .filter((entry) => entry.account === account)
            .map((entry) => (
              <p key={entry.account} className="text-muted-foreground text-xs">
                project {entry.scope.projectId ?? 'any'} · HTTP Digest
              </p>
            ))}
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

/** The clusters of each project, with a partial project kept visible. */
export function AtlasInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchAtlasInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Clusters</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading clusters" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
              <span className="text-sm">{inventoryLabel(resource.data)}</span>
            </div>
            {unavailableProjects(resource.data).map((project) => (
              <p key={project.id} className="text-destructive text-xs">
                {project.name ?? project.id}: {project.message}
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

/** What the Atlas actions really serve; query and execute stay disabled. */
export function AtlasActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant="outline">query · execute</Badge>
        <p className="text-muted-foreground text-xs">
          Query and execute are configuration-only: Control has no verified MongoDB data-plane
          contract, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
