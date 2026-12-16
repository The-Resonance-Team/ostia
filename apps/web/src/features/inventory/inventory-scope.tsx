import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowRight, Boxes, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import type { AdapterSurface, InventoryResource } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ScopeSelect } from '@/components/scope-select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchInventory } from '@/lib/control-api';
import { scopedHref, credentialsScopeHref } from '@/lib/control-links';
import {
  capabilityLabel,
  percentLabel,
  providerLabel,
  resourceLabel,
} from '@/lib/operations-display';
import { InventoryDetail } from './inventory-detail';

const resourcesPerPage = 30;

export function InventoryScope({ scope }: { scope: AdapterSurface }) {
  const { provider, account, capability, configured, inventory } = scope;
  const load = useCallback(
    (signal: AbortSignal) =>
      configured && inventory === 'remote'
        ? fetchInventory({ provider, account, capability, regions: 'all' }, signal)
        : Promise.resolve(null),
    [provider, account, capability, configured, inventory],
  );
  const { resource, reload } = useApiResource(load);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('all');
  const [page, setPage] = useState(1);
  const params = useSearchParams();
  const resourceHref = (row?: InventoryResource) =>
    scopedHref('/inventory', {
      provider,
      account,
      capability,
      resource: row?.id,
      kind: row?.kind,
      jurisdiction:
        row?.kind === 'r2-bucket' ? String(row.metadata?.Jurisdiction ?? 'default') : undefined,
    });
  const focus = useRef<HTMLAnchorElement>(null);
  const report = resource.status === 'ready' ? resource.data : null;
  const selected = report?.resources.find(
    (row) =>
      row.id === params.get('resource') &&
      (!params.has('kind') || row.kind === params.get('kind')) &&
      (!params.has('jurisdiction') ||
        String(row.metadata?.Jurisdiction ?? 'default') === params.get('jurisdiction')),
  );
  const kinds = [...new Set(report?.resources.map((row) => row.kind))].toSorted();
  const activeKind = kinds.includes(kind) ? kind : 'all';
  const term = search.trim().toLowerCase();
  const matches =
    report?.resources.filter(
      (row) =>
        (activeKind === 'all' || row.kind === activeKind) &&
        (!term ||
          [row.name, row.id, row.kind, ...Object.values(row.metadata ?? {}).map(String)].some(
            (part) => part?.toLowerCase().includes(term),
          )),
    ) ?? [];
  const lastPage = Math.max(1, Math.ceil(matches.length / resourcesPerPage));
  const currentPage = Math.min(page, lastPage);
  const start = (currentPage - 1) * resourcesPerPage;
  const visible = matches.slice(start, start + resourcesPerPage);
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ProviderLogo provider={provider} />
          <div className="min-w-0">
            <CardTitle>{providerLabel(provider)} resources</CardTitle>
            <p className="text-muted-foreground mt-1 text-sm break-words">
              {account} · {capabilityLabel(capability)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={scopedHref('/analytics/quotas', { provider, account, capability })}>
              View quota
            </Link>
          </Button>
          {configured && inventory === 'remote' && (
            <Button variant="outline" size="icon" aria-label="Refresh resources" onClick={reload}>
              <RefreshCw />
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {!configured ? (
          <EmptyState
            title="Credentials required"
            description="Complete the credential fields for this account and capability."
            action={
              <Button asChild variant="outline" size="sm">
                <Link href={credentialsScopeHref({ provider, account, capability })}>
                  Configure account
                </Link>
              </Button>
            }
          />
        ) : inventory === 'configuration' ? (
          <EmptyState
            title="Resource listing unavailable"
            description="This adapter exposes configuration only. Open Credentials to inspect its credential fields."
          />
        ) : resource.status === 'loading' ? (
          <ApiLoadingState label="Reading resources from provider" rows={3} />
        ) : resource.status === 'error' ? (
          <ApiErrorState
            title="Could not read resources"
            message={resource.message}
            onRetry={reload}
          />
        ) : (
          report && (
            <>
              {params.has('resource') && !selected && (
                <Alert>
                  <TriangleAlert />
                  <AlertTitle>Resource unavailable</AlertTitle>
                  <AlertDescription>
                    This resource was not returned for the selected account.
                    <Link href={resourceHref()} scroll={false} className="underline">
                      Clear resource link
                    </Link>
                  </AlertDescription>
                </Alert>
              )}
              {report.warnings?.map((warning) => (
                <Alert key={warning}>
                  <TriangleAlert />
                  <AlertTitle>Partial inventory</AlertTitle>
                  <AlertDescription>{warning}</AlertDescription>
                </Alert>
              ))}
              <div className="flex flex-wrap items-end gap-3">
                <div className="relative min-w-0 grow sm:max-w-xs">
                  <Search className="text-muted-foreground pointer-events-none absolute start-3 top-2.5 size-4" />
                  <Input
                    type="search"
                    id="inventory-search"
                    aria-label="Search resources"
                    className="ps-9"
                    placeholder="Search name, type, or ID"
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                {kinds.length > 1 && (
                  <ScopeSelect
                    id="inventory-kind"
                    label="Resource type"
                    hideLabel
                    value={activeKind}
                    options={[
                      { value: 'all', label: 'All resource types' },
                      ...kinds.map((value) => ({
                        value,
                        label: value === 'cost' ? 'Billing cost' : value.replaceAll('-', ' '),
                      })),
                    ]}
                    onChange={(value) => {
                      setKind(value);
                      setPage(1);
                    }}
                  />
                )}
                <StatusPill tone="neutral">
                  {report.headroom === 'unknown'
                    ? 'Provider allowance unknown'
                    : `${percentLabel(report.headroom)} provider allowance`}
                </StatusPill>
              </div>
              <p className="text-muted-foreground text-xs" role="status">
                {lastPage > 1
                  ? `${start + 1}–${start + visible.length} of ${matches.length} matching resources`
                  : `${matches.length} of ${report.resources.length} resources`}
              </p>
              {matches.length === 0 ? (
                <EmptyState
                  title={
                    term || activeKind !== 'all' ? 'No matching resources' : 'No resources returned'
                  }
                  description={
                    term || activeKind !== 'all'
                      ? 'Try a different name, type, or ID.'
                      : 'The provider returned an empty inventory for this scope.'
                  }
                />
              ) : (
                <ul className="divide-y overflow-hidden rounded-lg border">
                  {visible.map((row) => (
                    <li key={`${row.kind}:${row.id}:${row.metadata?.Jurisdiction ?? ''}`}>
                      <Link
                        href={resourceHref(row)}
                        scroll={false}
                        aria-haspopup="dialog"
                        className="hover:bg-muted/50 grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-start focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                        onClick={(event) => {
                          focus.current = event.currentTarget;
                        }}
                      >
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <Boxes className="text-primary size-4 shrink-0" />
                            <span className="break-all text-sm font-medium">
                              {resourceLabel(row)}
                            </span>
                          </span>
                          <span className="text-muted-foreground block ps-6 text-xs break-all">
                            {row.kind.replaceAll('-', ' ')}
                            {row.metadata?.Jurisdiction ? ` · ${row.metadata.Jurisdiction}` : ''}
                          </span>
                        </span>
                        <ArrowRight className="text-muted-foreground size-4" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {lastPage > 1 && (
                <nav aria-label="Resource pages" className="flex items-center justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-muted-foreground text-xs">
                    Page {currentPage} of {lastPage}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === lastPage}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </Button>
                </nav>
              )}
            </>
          )
        )}
      </CardContent>
      <Sheet
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) window.history.replaceState(null, '', resourceHref());
        }}
      >
        <SheetContent
          data-control-details=""
          className="w-full max-w-full overflow-y-auto overscroll-contain sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            if (focus.current?.isConnected) {
              event.preventDefault();
              focus.current.focus();
            }
          }}
        >
          {selected && <InventoryDetail resource={selected} scope={scope} />}
        </SheetContent>
      </Sheet>
    </Card>
  );
}
