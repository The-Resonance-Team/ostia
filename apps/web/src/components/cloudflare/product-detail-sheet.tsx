'use client';

import { useCallback, useMemo } from 'react';
import type {
  CloudflareInventoryQuery,
  CloudflareProductId,
  R2Jurisdiction,
} from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { StatusPill } from '@/components/status-pill';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchCloudflareResourceDetail } from '@/lib/control-api';
import { productLabel } from './products-model';

/**
 * One resource's detail in a side sheet.
 *
 * Every section is best effort: a section the token cannot read is listed as
 * unavailable next to the ones that answered, and the sheet never turns one
 * denied sub-resource into a whole-page error.
 */
export function ProductDetailSheet({
  product,
  id,
  account,
  jurisdiction,
  onClose,
}: {
  product: CloudflareProductId;
  id: string | undefined;
  account?: string;
  jurisdiction?: R2Jurisdiction;
  onClose: () => void;
}) {
  const query = useMemo<CloudflareInventoryQuery>(
    () => ({
      ...(account !== undefined && account !== '' && { account }),
      ...(jurisdiction !== undefined && { jurisdiction }),
    }),
    [account, jurisdiction],
  );
  const load = useCallback(
    async (signal: AbortSignal) =>
      id === undefined
        ? undefined
        : await fetchCloudflareResourceDetail(product, id, query, signal),
    [product, id, query],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Sheet
      open={id !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>
            {productLabel(product)}
            {id === undefined ? '' : ' · ' + id}
          </SheetTitle>
          <SheetDescription>
            Read directly from Cloudflare. A section this token cannot read is shown as unavailable
            instead of hiding the rest.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {resource.status === 'loading' && <ApiLoadingState label="Loading resource detail" />}
          {resource.status === 'error' && (
            <ApiErrorState message={resource.message} onRetry={reload} />
          )}
          {resource.status === 'ready' && resource.data && (
            <div className="space-y-3">
              {resource.data.consoleUrl && (
                <a
                  className="text-muted-foreground text-xs underline"
                  href={resource.data.consoleUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open in the Cloudflare dashboard
                </a>
              )}
              {resource.data.sections.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  This resource has no readable sections.
                </p>
              ) : (
                <ul className="space-y-2">
                  {resource.data.sections.map((section) => (
                    <li key={section.label} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">{section.label}</h3>
                        <StatusPill tone={section.status === 'available' ? 'good' : 'warning'}>
                          {section.status}
                        </StatusPill>
                      </div>
                      {section.status === 'available' && (
                        <pre className="bg-muted/40 mt-2 max-h-64 overflow-auto rounded p-2 text-xs">
                          {JSON.stringify(section.data, null, 2)}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
