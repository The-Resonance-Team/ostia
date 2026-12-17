'use client';

import { useCallback, useState } from 'react';
import type { GithubScope, GithubVerification } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { CloudCredentialCard } from '@/components/cloud/credential-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchGithubConnection,
  fetchGithubInventory,
  fetchGithubVerification,
  saveGithubScope,
} from '@/lib/control-api';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as GithubCredentialFields } from '@/features/connections/credential-fields';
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
 * The GitHub workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function GithubWorkspace({ account }: { account?: string }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <CloudCredentialCard
        provider="github"
        account={account}
        title="GitHub credentials"
        hint="Use a GitHub token with Actions read access. Workflows are listed only in repositories where this token has admin access."
      />
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <GithubConnectionPanel account={account} />
            <GithubInventoryPanel account={account} />
          </>
        )}
        <GithubActionsPanel />
      </div>
    </div>
  );
}

/** The organization/repository scope, with a bounded verify on demand. */
export function GithubConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchGithubConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<GithubVerification>();
  const [organization, setOrganization] = useState('');
  const [repository, setRepository] = useState('');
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
      setVerification(await fetchGithubVerification(account));
    } catch (failure) {
      setVerification({
        state: 'unavailable',
        message: failure instanceof Error ? failure.message : 'GitHub could not be checked',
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
      await saveGithubScope(account, {
        ...(organization.trim() === '' ? {} : { organization: organization.trim() }),
        ...(repository.trim() === '' ? {} : { repository: repository.trim() }),
      } satisfies GithubScope);
      setNotice('Scope saved.');
      setOrganization('');
      setRepository('');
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
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading GitHub scope" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (scope === undefined ? (
            <p className="text-muted-foreground text-xs">
              No stored GitHub scope for this account.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">scope: {scopeLabel(scope)}</p>
          ))}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="github-organization">Organization</Label>
            <Input
              id="github-organization"
              value={organization}
              placeholder={scope?.organization ?? 'octo-org'}
              onChange={(event) => setOrganization(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="github-repository">Repository</Label>
            <Input
              id="github-repository"
              value={repository}
              placeholder={scope?.repository ?? 'octo-org/control'}
              onChange={(event) => setRepository(event.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || (organization.trim() === '' && repository.trim() === '')}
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

/** The Actions workflows of one Account, repository by repository. */
export function GithubInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchGithubInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const state = inventoryState(resource.status === 'ready' ? resource.data : undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workflows</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading workflows" />}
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
                    Open workflow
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

/** What the GitHub actions really serve; run reads and dispatch stay disabled. */
export function GithubActionsPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        {['read-run', 'dispatch-approved-workflow'].map((action) => (
          <Badge key={action} variant="outline">
            {action}
          </Badge>
        ))}
        <p className="text-muted-foreground text-xs">
          Run reads and workflow dispatch are configuration-only: the baseline has no verified
          contract for them, so they are not offered.
        </p>
      </CardContent>
    </Card>
  );
}
