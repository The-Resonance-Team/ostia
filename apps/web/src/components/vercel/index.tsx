'use client';

import { useCallback, useState } from 'react';
import type { VercelScope, VercelVerification } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { CloudCredentialCard } from '@/components/cloud/credential-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchVercelConnection,
  fetchVercelInventory,
  fetchVercelVerification,
  saveVercelScope,
} from '@/lib/control-api';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as VercelCredentialFields } from '@/features/connections/credential-fields';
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
 * The Vercel workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function VercelWorkspace({ account }: { account?: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <CloudCredentialCard
        provider="vercel"
        account={account}
        title="Vercel credentials"
        hint="Use a Vercel access token for the team or project you want to inspect."
      />
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <VercelConnectionPanel account={account} />
            <VercelInventoryPanel account={account} />
          </>
        )}
        <VercelActionsPanel />
      </div>
    </div>
  );
}

/** The team/project scope, with a bounded verify on demand. */
export function VercelConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchVercelConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<VercelVerification>();
  const [teamId, setTeamId] = useState('');
  const [projectId, setProjectId] = useState('');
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
      setVerification(await fetchVercelVerification(account));
    } catch (failure) {
      setVerification({
        state: 'unavailable',
        message: failure instanceof Error ? failure.message : 'Vercel could not be checked',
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
      await saveVercelScope(account, {
        ...(teamId.trim() === '' ? {} : { teamId: teamId.trim() }),
        ...(projectId.trim() === '' ? {} : { projectId: projectId.trim() }),
      } satisfies VercelScope);
      setNotice('Scope saved.');
      setTeamId('');
      setProjectId('');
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
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading Vercel scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (scope === undefined ? (
            <p className="text-muted-foreground text-xs">
              No stored Vercel scope for this account.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">scope: {scopeLabel(scope)}</p>
          ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="vercel-team">Team ID</Label>
            <Input
              id="vercel-team"
              value={teamId}
              placeholder={scope?.teamId ?? 'team_...'}
              onChange={(event) => setTeamId(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vercel-project">Project ID</Label>
            <Input
              id="vercel-project"
              value={projectId}
              placeholder={scope?.projectId ?? 'prj_...'}
              onChange={(event) => setProjectId(event.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || (teamId.trim() === '' && projectId.trim() === '')}
            onClick={() => void saveScope()}
          >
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

/** The deployments of one Account; the other services say they are config-only. */
export function VercelInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchVercelInventory(account, signal),
    [account],
  );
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
                {entry.consoleUrl !== undefined && (
                  <a className="underline" href={entry.consoleUrl} target="_blank" rel="noreferrer">
                    Open deployment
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

/** What the Vercel actions really serve; every baseline write stays disabled. */
export function VercelActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {[
          'trigger-approved-deployment',
          'read-notification-configuration',
          'read-observations',
        ].map((action) => (
          <Badge key={action} variant="outline">
            {action}
          </Badge>
        ))}
        <p className="text-muted-foreground text-xs">
          Deployment triggers, notification configuration and observability reads are
          configuration-only: the baseline has no verified contract for them, so they are not
          offered.
        </p>
      </CardContent>
    </Card>
  );
}
