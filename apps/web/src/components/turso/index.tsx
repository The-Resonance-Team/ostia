'use client';

import { useCallback, useState } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchSettings,
  fetchTursoConnection,
  fetchTursoInventory,
  fetchTursoVerification,
} from '@/lib/control-api';
import type { CredentialField, TursoVerification } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import {
  headroomLabel,
  inventoryState,
  organizationRows,
  resourceMetadata,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as TursoCredentialFields };
export {
  headroomLabel,
  inventoryState,
  organizationRows,
  resourceMetadata,
  verificationTone,
} from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  rejected: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Turso workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function TursoWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'turso' && (account === undefined || field.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Turso credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <TursoWorkspaceLayout account={account} fields={resource.data.fields} onChanged={reload} />
  );
}

/**
 * The Turso workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the Account scope, a bounded verify and the per-organization database
 * inventory with its real (or explicitly unknown) headroom.
 */
export function TursoWorkspaceLayout({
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
          <CardTitle>Turso credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use the Turso Platform API token for the organization or group whose databases you want
            to list.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <TursoConnectionPanel account={account} />
            <TursoInventoryPanel account={account} />
          </>
        )}
        <TursoActionsPanel />
      </div>
    </div>
  );
}

/** The Account scope, with a bounded verify on demand. */
export function TursoConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchTursoConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<TursoVerification>();
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      setVerification(await fetchTursoVerification(account));
    } catch (error) {
      setVerification({
        state: 'unavailable',
        message: error instanceof Error ? error.message : 'Turso could not be checked',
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
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading Turso scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          resource.data.accounts
            .filter((entry) => entry.account === account)
            .map((entry) => (
              <p key={entry.account} className="text-muted-foreground text-xs">
                organization {entry.scope.organizationSlug ?? 'any'} · group{' '}
                {entry.scope.group ?? 'any'}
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

/** The organization databases and the one headroom judgement. */
export function TursoInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchTursoInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Databases</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading databases" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
              <span className="text-sm">{headroomLabel(resource.data.headroomPercent)}</span>
            </div>
            {organizationRows(resource.data).map((organization) => (
              <p key={organization.slug} className="text-muted-foreground text-xs">
                {organization.slug}: {organization.databases} database(s) ·{' '}
                {headroomLabel(organization.headroomPercent)}
                {organization.message === undefined ? '' : ` · ${organization.message}`}
              </p>
            ))}
            {resource.data.resources.map((entry) => (
              <div
                key={`${entry.id}-${entry.metadata?.Organization ?? ''}`}
                className="text-muted-foreground text-xs"
              >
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

/** What the Turso actions really serve; query and execute stay disabled. */
export function TursoActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <Badge variant="outline">query · execute</Badge>
        <p className="text-muted-foreground text-xs">
          Query and execute are configuration-only: Control has no verified libSQL execution
          contract, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
