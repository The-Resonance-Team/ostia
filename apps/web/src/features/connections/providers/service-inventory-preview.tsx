'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { InventoryMetadata, InventoryResource } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchInventory } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';
import { resourceLabel } from '@/lib/operations-display';
import type { Connection } from '../model';
import { detailProfiles } from './detail-profile';

const previewLimit = 5;

export function ServiceInventoryPreview({
  provider,
  account,
  capability,
}: Pick<Connection, 'provider' | 'account' | 'capability'>) {
  const load = useCallback(
    (signal: AbortSignal) => fetchInventory({ provider, account, capability }, signal),
    [provider, account, capability],
  );
  const { resource, reload } = useApiResource(load);
  const profile = detailProfiles[provider];
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>{profile.inventoryTitle}</CardTitle>
        <Button asChild size="sm" variant="outline">
          <Link href={scopedHref('/inventory', { provider, account, capability })}>
            Open inventory <ArrowUpRight aria-hidden />
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {resource.status === 'loading' && <ApiLoadingState label="Loading inventory" rows={2} />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <>
            {resource.data.warnings?.map((warning) => (
              <p key={warning} className="text-muted-foreground text-sm">
                {warning}
              </p>
            ))}
            {resource.data.resources.length > 0 ? (
              <>
                {profile.view === 'usage' ? (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {resource.data.resources.slice(0, previewLimit).map((item) => (
                      <li key={item.id} className="space-y-2 rounded-md border p-3">
                        <p className="text-sm font-medium">{resourceLabel(item)}</p>
                        <Metadata resource={item} fields={profile.metadata} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {resource.data.resources.slice(0, previewLimit).map((item) => (
                      <li key={item.id} className="space-y-1 px-3 py-2.5">
                        <p className="break-words text-sm font-medium">{resourceLabel(item)}</p>
                        <Metadata resource={item} fields={profile.metadata} />
                      </li>
                    ))}
                  </ul>
                )}
                {resource.data.resources.length > previewLimit && (
                  <p className="text-muted-foreground text-xs">
                    Showing {previewLimit} of {resource.data.resources.length} returned
                  </p>
                )}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                The Provider returned no resources for this Service.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Metadata({
  resource,
  fields,
}: {
  resource: InventoryResource;
  fields: readonly string[];
}) {
  const values = fields.flatMap((field) => {
    const value = resource.metadata?.[field];
    return value === undefined ? [] : [{ field, value }];
  });
  if (!values.length) return null;
  return (
    <dl className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {values.map(({ field, value }) => (
        <div key={field} className="flex min-w-0 gap-1">
          <dt className="shrink-0">{field}</dt>
          <dd className="text-foreground break-all">{displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function displayValue(value: InventoryMetadata) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'object' ? value.join(', ') : String(value);
}
