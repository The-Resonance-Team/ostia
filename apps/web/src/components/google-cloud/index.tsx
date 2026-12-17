'use client';

import { useCallback, useState } from 'react';
import type { GoogleCloudVerification } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { CloudCredentialCard } from '@/components/cloud/credential-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchGoogleCloudConnection,
  fetchGoogleCloudInventory,
  fetchGoogleCloudVerification,
  saveGoogleCloudScope,
} from '@/lib/control-api';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as GoogleCloudCredentialFields } from '@/features/connections/credential-fields';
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
 * The Google Cloud workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function GoogleCloudWorkspace({ account }: { account?: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <CloudCredentialCard
        provider="google-cloud"
        account={account}
        title="Google Cloud credentials"
        hint="Use a service account JSON key and the project or organization it may inspect."
      />
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <GoogleCloudConnectionPanel account={account} />
            <GoogleCloudInventoryPanel account={account} />
          </>
        )}
        <GoogleCloudActionsPanel />
      </div>
    </div>
  );
}

/** The project/organization scope, with a bounded verify on demand. */
export function GoogleCloudConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchGoogleCloudConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<GoogleCloudVerification>();
  const [projectId, setProjectId] = useState('');
  const [organizationId, setOrganizationId] = useState('');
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
      setVerification(await fetchGoogleCloudVerification(account));
    } catch (failure) {
      setVerification({
        state: 'unavailable',
        message: failure instanceof Error ? failure.message : 'Google Cloud could not be checked',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };
  const saveScope = async () => {
    if ((projectId.trim() === '') === (organizationId.trim() === '')) {
      setError('Enter exactly one of a project id or an organization id.');
      return;
    }
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await saveGoogleCloudScope(
        account,
        projectId.trim() === ''
          ? { organizationId: organizationId.trim() }
          : { projectId: projectId.trim() },
      );
      setNotice('Scope saved.');
      setProjectId('');
      setOrganizationId('');
      reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The scope could not be saved');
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
          <ApiLoadingState rows={2} label="Loading Google Cloud scope" />
        )}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (scope === undefined ? (
            <p className="text-muted-foreground text-xs">
              No stored Google Cloud scope for this account.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">scope: {scopeLabel(scope)}</p>
          ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="gcp-project">Project id</Label>
            <Input
              id="gcp-project"
              value={projectId}
              placeholder={scope?.projectId ?? 'fixture-project'}
              onChange={(event) => setProjectId(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gcp-organization">Organization id</Label>
            <Input
              id="gcp-organization"
              value={organizationId}
              placeholder={scope?.organizationId ?? '123456789012'}
              onChange={(event) => setOrganizationId(event.target.value)}
            />
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void saveScope()}>
            Save scope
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

/** The Cloud Asset resources of one Account, grouped by service. */
export function GoogleCloudInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchGoogleCloudInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Assets</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading assets" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={state === 'ready' ? 'secondary' : 'outline'}>{state}</Badge>
              <span className="text-sm">{inventoryLabel(resource.data)}</span>
            </div>
            {resource.data.services.map((entry) => (
              <p key={entry.service} className="text-muted-foreground text-xs">
                {entry.service}: {entry.state}
                {entry.message === undefined ? '' : ` - ${entry.message}`}
              </p>
            ))}
            {resource.data.warnings.map((warning) => (
              <p key={warning} className="text-destructive text-xs">
                {warning}
              </p>
            ))}
            {resource.data.resources.map((entry) => (
              <div key={entry.id} className="text-muted-foreground text-xs">
                <p className="text-foreground text-sm">{entry.name ?? entry.id}</p>
                <p>{entry.kind}</p>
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

/** What the Google Cloud actions really serve; every baseline write stays disabled. */
export function GoogleCloudActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {['invoke-service', 'run-job', 'invoke-function', 'publish-message'].map((action) => (
          <Badge key={action} variant="outline">
            {action}
          </Badge>
        ))}
        <p className="text-muted-foreground text-xs">
          Every baseline write handler is configuration-only: Control has no verified invoke, run or
          publish contract, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
