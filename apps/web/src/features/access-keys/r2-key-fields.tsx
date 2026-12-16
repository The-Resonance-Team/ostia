'use client';

import { useCallback, useState } from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';
import Link from 'next/link';
import type { AccessKeyAccount, R2Jurisdiction, R2KeyPermission } from '@ostia/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScopeSelect } from '@/components/scope-select';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchCredentialVerifications, fetchInventory } from '@/lib/control-api';
import { isUnavailableReadState } from '@/lib/connection-status';
import { cloudflareConnectionHref, credentialsScopeHref } from '@/lib/control-links';
import { keyPermissionLabels } from './key-display';

const address = { provider: 'cloudflare', capability: 'storage' } as const;
const jurisdictions = [
  { value: 'default', label: 'Default' },
  { value: 'eu', label: 'European Union' },
  { value: 'us', label: 'United States' },
  { value: 'fedramp', label: 'FedRAMP' },
];
const manual = 'manual';

function bucketValue(bucket: string, jurisdiction: unknown) {
  return JSON.stringify([bucket, jurisdiction ?? 'default']);
}

export function R2Permissions({
  permissions,
  value,
  onChange,
}: {
  permissions: R2KeyPermission[];
  value: R2KeyPermission | '';
  onChange: (value: R2KeyPermission) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor="access-key-permission">Permissions</Label>
      <select
        id="access-key-permission"
        name="permission"
        className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
        required
        value={value}
        disabled={permissions.length === 0}
        onChange={(event) => {
          const permission = permissions.find((item) => item === event.target.value);
          if (permission) onChange(permission);
        }}
      >
        {value === '' && (
          <option value="" disabled>
            Choose permissions
          </option>
        )}
        {permissions.map((permission) => (
          <option key={permission} value={permission}>
            {keyPermissionLabels[permission]}
          </option>
        ))}
      </select>
    </div>
  );
}

export function R2KeyFields({
  accounts,
  account,
  bucket,
  jurisdiction,
  onAccountChange,
  onBucketChange,
  onJurisdictionChange,
  newBucket,
}: {
  accounts: AccessKeyAccount[];
  account?: AccessKeyAccount;
  bucket: string;
  jurisdiction: R2Jurisdiction;
  onAccountChange: (value: string) => void;
  onBucketChange: (value: string) => void;
  onJurisdictionChange: (value: R2Jurisdiction) => void;
  newBucket: boolean;
}) {
  const [manualEntry, setManualEntry] = useState(false);
  const accountName = account?.account;
  const load = useCallback(
    (signal: AbortSignal) =>
      accountName
        ? fetchInventory(
            { provider: 'cloudflare', capability: 'storage', account: accountName, regions: 'all' },
            signal,
          )
        : Promise.resolve(null),
    [accountName],
  );
  const { resource, reload } = useApiResource(load);
  const { resource: verifications } = useApiResource(fetchCredentialVerifications);
  const unavailable = new Map<string, string>();
  if (verifications.status === 'ready') {
    for (const entry of verifications.data) {
      if (
        entry.provider !== address.provider ||
        entry.capability !== address.capability ||
        !accounts.some((option) => option.account === entry.account) ||
        (entry.account === accountName && resource.status === 'ready')
      )
        continue;
      const check = entry.history.find(
        ({ current, state }) => current && isUnavailableReadState(state),
      );
      if (check) unavailable.set(entry.account, check.message);
    }
  }
  if (accountName && resource.status === 'error') unavailable.set(accountName, resource.message);
  const buckets = resource.status === 'ready' ? (resource.data?.resources ?? []) : [];
  const fromCatalog =
    !newBucket &&
    !manualEntry &&
    buckets.length > 0 &&
    (!bucket ||
      buckets.some(
        (row) =>
          bucketValue(row.id, row.metadata?.Jurisdiction) === bucketValue(bucket, jurisdiction),
      ));
  if (!accounts.length)
    return (
      <Link className="text-sm underline" href={cloudflareConnectionHref}>
        Connect a Cloudflare R2 account
      </Link>
    );
  const byReason = new Map<string, string[]>();
  for (const [name, reason] of unavailable) {
    const names = byReason.get(reason);
    if (names) names.push(name);
    else byReason.set(reason, [name]);
  }
  const loadingBuckets =
    account && !newBucket && !manualEntry && !bucket && resource.status === 'loading';
  const accountsByAvailability = accounts.toSorted(
    (a, b) => Number(unavailable.has(a.account)) - Number(unavailable.has(b.account)),
  );

  return (
    <>
      <ScopeSelect
        id="access-key-account"
        label="Cloudflare account"
        placeholder="Choose a Cloudflare account"
        value={account?.id ?? ''}
        options={accountsByAvailability.map((entry) => ({
          value: entry.id,
          label: unavailable.has(entry.account) ? `${entry.account} · Unavailable` : entry.account,
        }))}
        onChange={(value) => {
          setManualEntry(false);
          onAccountChange(value);
        }}
      />
      {!account && (
        <p className="rounded-md bg-muted/45 px-3 py-2 text-sm text-muted-foreground">
          Select an account to load its buckets.
        </p>
      )}
      {loadingBuckets && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
          <p className="text-sm text-muted-foreground" role="status">
            Loading buckets…
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setManualEntry(true)}>
            Enter bucket name
          </Button>
        </div>
      )}
      {account && !newBucket && resource.status === 'error' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warning/25 bg-status-warning/5 px-3 py-2">
          <p className="text-sm font-medium">Bucket inventory unavailable</p>
          <Button type="button" size="sm" variant="outline" onClick={reload}>
            <RotateCw aria-hidden /> Retry
          </Button>
        </div>
      )}
      {account &&
        !loadingBuckets &&
        (fromCatalog ? (
          <ScopeSelect
            id="access-key-buckets"
            label="Bucket name"
            placeholder="Choose an existing bucket"
            value={bucket ? bucketValue(bucket, jurisdiction) : ''}
            options={[
              ...buckets.map((row) => ({
                value: bucketValue(row.id, row.metadata?.Jurisdiction),
                label: `${row.name ?? row.id} · ${row.metadata?.Jurisdiction ?? 'default'}`,
              })),
              { value: manual, label: 'Enter a bucket name' },
            ]}
            onChange={(value) => {
              if (value === manual) {
                setManualEntry(true);
                return;
              }
              const selected = buckets.find(
                (row) => bucketValue(row.id, row.metadata?.Jurisdiction) === value,
              );
              if (!selected) return;
              onBucketChange(selected.id);
              onJurisdictionChange(r2Jurisdiction(selected.metadata?.Jurisdiction));
            }}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="access-key-bucket">Bucket name</Label>
              <Input
                id="access-key-bucket"
                value={bucket}
                required
                onChange={(event) => onBucketChange(event.target.value)}
              />
            </div>
            <ScopeSelect
              id="access-key-jurisdiction"
              label="Jurisdiction"
              value={jurisdiction}
              options={jurisdictions}
              onChange={(value) => onJurisdictionChange(r2Jurisdiction(value))}
            />
            {!newBucket && buckets.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-fit"
                onClick={() => {
                  setManualEntry(false);
                  onBucketChange('');
                }}
              >
                Choose an existing bucket
              </Button>
            )}
          </div>
        ))}
      {unavailable.size > 0 && (
        <section
          aria-labelledby="r2-unavailable"
          className="space-y-2 rounded-md border border-status-warning/25 bg-status-warning/5 px-3 py-2.5"
        >
          <h3 id="r2-unavailable" className="flex items-center gap-1.5 text-xs font-semibold">
            <AlertCircle className="size-3.5 text-status-warning" aria-hidden />
            Unavailable{' '}
            <span aria-hidden className="font-normal text-muted-foreground">
              · {unavailable.size}
            </span>
          </h3>
          <ul className="space-y-2">
            {[...byReason].map(([reason, names]) => (
              <li key={reason} className="space-y-1">
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {names.map((name) => (
                    <Link
                      key={name}
                      className="max-w-full break-all font-medium underline-offset-4 hover:underline"
                      href={credentialsScopeHref({ ...address, account: name })}
                    >
                      {name}
                    </Link>
                  ))}
                </div>
                <p className="break-words text-xs text-muted-foreground">{reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {account && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Link className="underline" href={cloudflareConnectionHref}>
            Manage Cloudflare connection
          </Link>
          <Link
            className="underline"
            href={credentialsScopeHref({ ...address, account: account.account })}
          >
            Account credentials
          </Link>
        </div>
      )}
    </>
  );
}

export function r2Jurisdiction(value: unknown): R2Jurisdiction {
  return value === 'eu' || value === 'us' || value === 'fedramp' ? value : 'default';
}
