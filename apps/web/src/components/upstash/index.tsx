'use client';

import { useCallback } from 'react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchSettings, fetchUpstashBandwidth, fetchUpstashInventory } from '@/lib/control-api';
import type { CredentialField } from '@ostia/contracts';
import { CredentialFields } from '@/features/connections/credential-fields';
import { bandwidthLabel, bandwidthState, bandwidthTone, unavailableServices } from './model';

// The Hub credential editor, owned by the provider and unchanged.
export { CredentialFields as UpstashCredentialFields };
export {
  bandwidthLabel,
  bandwidthState,
  bandwidthTone,
  formatBytes,
  unavailableServices,
} from './model';

/**
 * The Upstash workspace for one Account: its Credential fields plus the two
 * provider-first panels. The fields come from the same settings read the
 * Hub credential editor uses, so its behavior is unchanged.
 */
export function UpstashWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === 'upstash' && (account === undefined || field.account === account),
        ),
      };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return <ApiLoadingState rows={4} label="Loading Upstash credentials" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return (
    <UpstashWorkspaceLayout account={account} fields={resource.data.fields} onChanged={reload} />
  );
}

const toneClass = {
  ok: 'border-emerald-500/40 text-emerald-600',
  low: 'border-amber-500/40 text-amber-600',
  exhausted: 'border-destructive/40 text-destructive',
  unknown: 'text-muted-foreground',
} as const;

/**
 * The Upstash workspace layout.
 *
 * The Hub credential editor keeps its visuals and behavior; the layout adds
 * the two credential planes' state and the measured bandwidth beside it.
 */
export function UpstashWorkspaceLayout({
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
          <CardTitle>Upstash credentials</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            The account email and Developer API key read inventory. The database REST URL and token
            are a separate data plane and are only sent to their own Upstash host.
          </p>
          <CredentialFields fields={[...fields]} onChanged={onChanged} />
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && (
          <>
            <UpstashBandwidthPanel account={account} />
            <UpstashServicesPanel account={account} />
          </>
        )}
      </div>
    </div>
  );
}

/** The free Redis bandwidth: measured only when every counter was read. */
export function UpstashBandwidthPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchUpstashBandwidth(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bandwidth</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading bandwidth" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={toneClass[bandwidthTone(resource.data)]}>
                {bandwidthState(resource.data)}
              </Badge>
              <span className="text-sm">{bandwidthLabel(resource.data)}</span>
            </div>
            {resource.data.databases.length > 0 && (
              <ul className="text-muted-foreground space-y-1 text-xs">
                {resource.data.databases.map((database) => (
                  <li key={database.databaseId}>
                    {database.databaseName}: {database.headroomPercent ?? 'unknown'}% headroom
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Redis, QStash and Vector: each product read independently. */
export function UpstashServicesPanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchUpstashInventory(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Services</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading services" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            <div className="flex flex-wrap gap-2">
              {resource.data.services.map((service) => (
                <Badge
                  key={service.service}
                  variant={service.state === 'ok' ? 'secondary' : 'outline'}
                >
                  {service.service}: {service.state}
                </Badge>
              ))}
            </div>
            {unavailableServices(resource.data).map((service) => (
              <p key={service.service} className="text-destructive text-xs">
                {service.service}: {service.message}
              </p>
            ))}
            <p className="text-muted-foreground text-xs">
              {resource.data.resources.length} resources ·{' '}
              {resource.data.partial ? 'partial' : 'complete'}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
