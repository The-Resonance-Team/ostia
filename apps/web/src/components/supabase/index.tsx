'use client';

import { useCallback, useState } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchSettings,
  fetchSupabaseConnection,
  fetchSupabaseInventory,
  fetchSupabaseVerification,
  runSupabaseAction,
} from '@/lib/control-api';
import type { CredentialField, SupabaseActionResult, SupabaseVerification } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import {
  bucketActionSupported,
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  unavailableServices,
  verificationTone,
} from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as SupabaseCredentialFields };
export {
  bucketActionSupported,
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  unavailableServices,
  verificationTone,
} from './model';

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  rejected: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Supabase workspace for one Account: its Credential fields plus the
 * provider-first panels. The fields come from the same settings read the Hub
 * credential editor uses, so its behavior is unchanged.
 */
export function SupabaseWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'supabase' && (account === undefined || field.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Supabase credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <SupabaseWorkspaceLayout account={account} fields={resource.data.fields} onChanged={reload} />
  );
}

/**
 * The Supabase workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the Account scope, a bounded verify, the three-surface inventory and the
 * one bucket action the product really serves.
 */
export function SupabaseWorkspaceLayout({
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
          <CardTitle>Supabase credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Use a Supabase access token and the project reference. Storage and Edge Functions are
            read for that project.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <SupabaseConnectionPanel account={account} />
            <SupabaseInventoryPanel account={account} />
            <SupabaseBucketsPanel account={account} />
          </>
        )}
      </div>
    </div>
  );
}

/** The Account scope, with a bounded verify on demand. */
export function SupabaseConnectionPanel({ account }: { account: string }) {
  const load = useCallback((signal: AbortSignal) => fetchSupabaseConnection(signal), []);
  const { resource, reload } = useApiResource(load);
  const [verification, setVerification] = useState<SupabaseVerification>();
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      setVerification(await fetchSupabaseVerification(account));
    } catch (error) {
      setVerification({
        state: 'unavailable',
        message: error instanceof Error ? error.message : 'Supabase could not be checked',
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
        {resource.status === 'loading' && (
          <ApiLoadingState rows={2} label="Loading Supabase scope" />
        )}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          resource.data.accounts
            .filter((entry) => entry.account === account)
            .map((entry) => (
              <p key={entry.account} className="text-muted-foreground text-xs">
                project {entry.scope.projectRef} · organization{' '}
                {entry.scope.organizationSlug ?? 'any'} · storage key{' '}
                {entry.storage.configured ? 'set' : 'not set'}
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

/** The project, its buckets and its functions, each surface independent. */
export function SupabaseInventoryPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchSupabaseInventory(account, signal),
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
            {unavailableServices(resource.data).map((service) => (
              <p key={service.service} className="text-destructive text-xs">
                {service.service}: {service.message}
              </p>
            ))}
            {resource.data.resources.map((entry) => (
              <div key={`${entry.service}-${entry.id}`} className="text-muted-foreground text-xs">
                <p className="text-foreground text-sm">
                  {entry.name ?? entry.id}{' '}
                  <span className="text-muted-foreground">({entry.service})</span>
                </p>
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

/** The one storage action: create or delete a bucket with the service key. */
export function SupabaseBucketsPanel({ account }: { account: string }) {
  const [bucket, setBucket] = useState('');
  const [result, setResult] = useState<SupabaseActionResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (action: 'create-bucket' | 'delete-bucket') => {
    if (!bucketActionSupported(action) || bucket.trim() === '') return;
    setBusy(true);
    setError('');
    try {
      setResult(await runSupabaseAction({ account, action, bucket: bucket.trim() }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The bucket action failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Storage bucket</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="supabase-bucket">Bucket name</Label>
        <Input
          id="supabase-bucket"
          value={bucket}
          disabled={busy}
          onChange={(event) => setBucket(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void run('create-bucket')}>
            Create bucket
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run('delete-bucket')}
          >
            Delete bucket
          </Button>
        </div>
        {result !== undefined && (
          <p className="text-muted-foreground text-xs">
            {result.action}: {result.supported ? 'done' : (result.reason ?? 'unsupported')}
          </p>
        )}
        {error !== '' && <p className="text-destructive text-xs">{error}</p>}
        <p className="text-muted-foreground text-xs">
          Object reads, writes and deletes and function invocation are configuration-only and are
          not offered.
        </p>
      </CardContent>
    </Card>
  );
}
