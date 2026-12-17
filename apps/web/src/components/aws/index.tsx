'use client';

import { useCallback, useState } from 'react';
import type { AwsVerification } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { CloudCredentialCard } from '@/components/cloud/credential-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchAwsConnection,
  fetchAwsInventory,
  fetchAwsVerification,
  saveAwsScope,
} from '@/lib/control-api';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as AwsCredentialFields } from '@/features/connections/credential-fields';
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
 * The AWS workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function AwsWorkspace({ account }: { account?: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <CloudCredentialCard
        provider="aws"
        account={account}
        title="AWS credentials"
        hint="Use an access key pair with read permissions in the region you want to inspect. Include the session token for temporary credentials."
      />
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <AwsConnectionPanel account={account} />
            <AwsInventoryPanel account={account} />
          </>
        )}
        <AwsActionsPanel />
      </div>
    </div>
  );
}

/** The region scope, with a bounded verify on demand. */
export function AwsConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchAwsConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<AwsVerification>();
  const [region, setRegion] = useState('');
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
      setVerification(await fetchAwsVerification(account));
    } catch (failure) {
      setVerification({
        state: 'unavailable',
        message: failure instanceof Error ? failure.message : 'AWS could not be checked',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };
  const saveRegion = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await saveAwsScope(account, { region: region.trim() });
      setNotice('Region saved.');
      setRegion('');
      reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The region could not be saved');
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
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading AWS scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (scope === undefined ? (
            <p className="text-muted-foreground text-xs">No stored AWS scope for this account.</p>
          ) : (
            <p className="text-muted-foreground text-xs">scope: {scopeLabel(scope)}</p>
          ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="aws-region">Region</Label>
            <Input
              id="aws-region"
              value={region}
              placeholder={scope?.region ?? 'us-east-1'}
              onChange={(event) => setRegion(event.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || region.trim() === ''}
            onClick={() => void saveRegion()}
          >
            Save region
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

/** The Cloud Control resources of one Account, grouped by service. */
export function AwsInventoryPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchAwsInventory(account, signal), [account]);
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Resources</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading resources" />}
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

/** What the AWS actions really serve; every baseline write stays disabled. */
export function AwsActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {['invoke-function', 'read-object', 'query-database', 'read-table'].map((action) => (
          <Badge key={action} variant="outline">
            {action}
          </Badge>
        ))}
        <p className="text-muted-foreground text-xs">
          Every baseline write handler is configuration-only: Control has no verified invoke,
          object, SQL or item contract, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
