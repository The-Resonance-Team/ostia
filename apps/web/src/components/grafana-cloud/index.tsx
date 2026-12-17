'use client';

import { useCallback, useState } from 'react';
import type { GrafanaCloudVerification } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { CloudCredentialCard } from '@/components/cloud/credential-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchGrafanaCloudConnection,
  fetchGrafanaCloudInventory,
  fetchGrafanaCloudVerification,
  saveGrafanaCloudScope,
} from '@/lib/control-api';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as GrafanaCloudCredentialFields } from '@/features/connections/credential-fields';
export {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  rejected: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Grafana Cloud workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function GrafanaCloudWorkspace({ account }: { account?: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <CloudCredentialCard
        provider="grafana-cloud"
        account={account}
        title="Grafana Cloud credentials"
        hint="Use a Grafana Cloud Access Policy token with stacks:read and enter the organization slug."
      />
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <GrafanaCloudConnectionPanel account={account} />
            <GrafanaCloudInventoryPanel account={account} />
          </>
        )}
        <GrafanaCloudActionsPanel />
      </div>
    </div>
  );
}

/** The organization scope, with a bounded verify on demand. */
export function GrafanaCloudConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchGrafanaCloudConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<GrafanaCloudVerification>();
  const [organization, setOrganization] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const scope =
    resource.status === 'ready'
      ? resource.data.accounts.find((entry) => entry.account === account)?.scope
      : undefined;
  const verify = async () => {
    setBusy(true);
    try {
      setVerification(await fetchGrafanaCloudVerification(account));
    } catch (failure) {
      setVerification({
        state: 'unavailable',
        message: failure instanceof Error ? failure.message : 'Grafana Cloud could not be checked',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };
  const saveScope = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await saveGrafanaCloudScope(account, { organization: organization.trim() });
      setNotice('Organization saved.');
      setOrganization('');
      reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The organization could not be saved');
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
        {resource.status === 'loading' && (
          <ApiLoadingState rows={2} label="Loading Grafana Cloud scope" />
        )}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (scope === undefined ? (
            <p className="text-muted-foreground text-xs">
              No stored Grafana Cloud scope for this account.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">scope: {scopeLabel(scope)}</p>
          ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="grafana-organization">Organization slug</Label>
            <Input
              id="grafana-organization"
              value={organization}
              placeholder={scope?.organization ?? 'my-org'}
              onChange={(event) => setOrganization(event.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || organization.trim() === ''}
            onClick={() => void saveScope()}
          >
            Save organization
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void verify()}>
            {busy ? 'Working…' : 'Verify'}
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
        {notice !== '' && <p className="text-muted-foreground text-xs">{notice}</p>}
        {error !== '' && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** The stacks of one organization. */
export function GrafanaCloudInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchGrafanaCloudInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stacks</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading stacks" />}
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
                {entry.consoleUrl !== undefined && (
                  <a className="underline" href={entry.consoleUrl} target="_blank" rel="noreferrer">
                    Open stack
                  </a>
                )}
              </div>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** What the Grafana Cloud actions really serve; metrics, logs and traces stay disabled. */
export function GrafanaCloudActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {['read-metrics', 'read-logs', 'read-traces'].map((action) => (
          <Badge key={action} variant="outline">
            {action}
          </Badge>
        ))}
        <p className="text-muted-foreground text-xs">
          Metrics, logs and traces reads are configuration-only: the baseline has no verified query
          contract for them, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
