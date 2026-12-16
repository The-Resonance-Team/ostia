'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Plus, RefreshCw } from 'lucide-react';
import type { CloudflareConnectionStatus } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import { request } from '@/lib/control-api';
import { CloudflareServiceChecks } from './cloudflare-service-checks';
import { accountHref, type ConnectionDirectory } from '../model';

const endpoint = '/settings/cloudflare-connection';

function loadCloudflare(signal: AbortSignal) {
  return request<CloudflareConnectionStatus>(endpoint, { signal });
}

export function CloudflareConnection({
  reload,
  directory,
}: {
  reload: () => void;
  directory: ConnectionDirectory;
}) {
  const { resource, reload: reloadStatus } = useApiResource(loadCloudflare);
  const [token, setToken] = useState('');
  const tokenInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState<'refresh' | 'token' | 'primary' | 'import'>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<CloudflareConnectionStatus>();
  const status = saved ?? (resource.status === 'ready' ? resource.data : undefined);
  const connected = status?.configured === true;
  const tokens = status?.tokens ?? [];
  const syncedAccounts = saved?.syncedAccounts;
  useEffect(() => {
    if (editing) tokenInput.current?.focus();
  }, [editing]);

  async function save(
    mode: 'refresh' | 'token' | 'primary' | 'import',
    primary?: { tokenId: string; accountId: string },
  ) {
    const value = token.trim();
    if (saving || (mode === 'token' && !value)) return;
    setSaving(mode);
    setError(undefined);
    try {
      const result = await request<CloudflareConnectionStatus>(endpoint, {
        method: mode === 'primary' ? 'PATCH' : 'PUT',
        body: JSON.stringify(
          primary ??
            (mode === 'token'
              ? { token: value }
              : mode === 'import'
                ? { importSavedToken: true }
                : {}),
        ),
      });
      setSaved(result);
      setToken('');
      setEditing(false);
      reload();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Cloudflare connection could not be saved',
      );
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <div className="space-y-5">
      <Card id="cloudflare-connection" className="scroll-mt-24 gap-4">
        <CardHeader className="flex items-center gap-3">
          <ProviderLogo provider="cloudflare" />
          <div>
            <CardTitle>Cloudflare API tokens</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Connect multiple accounts and combine access across tokens
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!status && resource.status === 'loading' && (
            <ApiLoadingState label="Checking Cloudflare connection" />
          )}
          {!status && resource.status === 'error' && (
            <ApiErrorState message={resource.message} onRetry={reloadStatus} />
          )}
          {connected && (
            <div role="status" className="rounded-lg border bg-muted/40 px-3.5 py-3">
              <p className="text-sm">
                <span className="font-semibold tabular-nums">{status.accountCount}</span>{' '}
                {status.accountCount === 1 ? 'account' : 'accounts'} linked
              </p>
              {tokens.length > 0 && (
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {tokens.length} {tokens.length === 1 ? 'token' : 'tokens'} saved
                </p>
              )}
            </div>
          )}
          {tokens.length > 0 && (
            <ul aria-label="Saved Cloudflare tokens" className="grid gap-3">
              {tokens.map(
                ({ id, accountCount, accountIds, primaryAccountId, discoveryFailed }, index) => {
                  const accounts =
                    status?.accounts?.filter(({ id: accountId }) =>
                      accountIds?.includes(accountId),
                    ) ?? [];
                  const primary = accounts.find(
                    ({ id: accountId }) => accountId === primaryAccountId,
                  );
                  return (
                    <li key={id} className="space-y-3 rounded-lg border px-3.5 py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-medium">Token {index + 1}</span>
                        <span className="text-muted-foreground text-xs">
                          {accountCount} {accountCount === 1 ? 'account' : 'accounts'}
                        </span>
                        {discoveryFailed && <StatusPill tone="warning">Refresh failed</StatusPill>}
                        {accounts.length > 0 && !primary && (
                          <StatusPill tone="warning">Primary account required</StatusPill>
                        )}
                      </div>
                      {accounts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Label htmlFor={`cloudflare-primary-${id}`}>Primary account</Label>
                          <select
                            id={`cloudflare-primary-${id}`}
                            aria-label={`Primary account for token ${index + 1}`}
                            className="bg-background border-input min-h-9 max-w-full rounded-md border px-2"
                            value={primary?.id ?? ''}
                            disabled={Boolean(saving)}
                            onChange={(event) =>
                              void save('primary', { tokenId: id, accountId: event.target.value })
                            }
                          >
                            <option value="" disabled>
                              Choose account
                            </option>
                            {accounts.map(({ id: accountId, account, name }) => (
                              <option key={accountId} value={accountId}>
                                {name ?? account}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                        {accounts.map(({ id: accountId, account, name }) => (
                          <li key={accountId}>
                            <Link
                              href={accountHref({ provider: 'cloudflare', account })}
                              className="underline"
                            >
                              {name ?? account}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                },
              )}
            </ul>
          )}
          {saved?.importFailures && (
            <p role="status" className="text-muted-foreground text-sm">
              {saved.importFailures} saved{' '}
              {saved.importFailures === 1 ? 'token could' : 'tokens could'} not discover accounts.
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          {connected && !editing && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={Boolean(saving)}
                onClick={() => {
                  setError(undefined);
                  setEditing(true);
                }}
              >
                <Plus aria-hidden />
                Add token
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={Boolean(saving)}
                onClick={() => void save('refresh')}
              >
                <RefreshCw
                  className={saving === 'refresh' ? 'animate-spin' : undefined}
                  aria-hidden
                />
                {saving === 'refresh' ? 'Refreshing accounts…' : 'Refresh accounts'}
              </Button>
            </div>
          )}
          {status?.canImportSavedToken && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(saving)}
              onClick={() => void save('import')}
            >
              {saving === 'import' ? 'Discovering accounts…' : 'Discover with saved credentials'}
            </Button>
          )}
          {status && (!connected || editing) && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save('token');
              }}
              className="max-w-2xl space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="cloudflare-connection-token">User API token</Label>
                <Input
                  ref={tokenInput}
                  id="cloudflare-connection-token"
                  type="password"
                  autoComplete="off"
                  placeholder="Paste a Cloudflare User API Token"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  aria-describedby="cloudflare-token-permissions"
                  required
                  disabled={Boolean(saving)}
                />
                <p
                  id="cloudflare-token-permissions"
                  className="text-muted-foreground text-xs leading-relaxed"
                >
                  Grant <strong>Account Settings Read</strong> to discover accounts. Add{' '}
                  <strong>Account API Tokens Write</strong> when this token will issue R2 keys.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={Boolean(saving) || !token.trim()} type="submit">
                  {saving === 'token'
                    ? 'Connecting accounts…'
                    : connected
                      ? 'Save token'
                      : 'Connect accounts'}
                </Button>
                {connected && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={Boolean(saving)}
                    onClick={() => {
                      setToken('');
                      setError(undefined);
                      setEditing(false);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          )}
        </CardContent>
      </Card>
      {syncedAccounts && syncedAccounts.length > 0 && (
        <CloudflareServiceChecks
          accounts={syncedAccounts}
          connections={directory.connections.filter(({ provider }) => provider === 'cloudflare')}
        />
      )}
    </div>
  );
}
