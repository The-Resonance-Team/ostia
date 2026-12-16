'use client';

import { useCallback, useState } from 'react';
import type {
  CloudflareInventoryResponse,
  CloudflareProductCatalog,
  CloudflareProductId,
  CloudflareProductInventory,
  R2Jurisdiction,
} from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchCloudflareInventory,
  fetchCloudflareProductPage,
  fetchCloudflareProducts,
} from '@/lib/control-api';
import { ProductActionDialog } from './product-action-dialog';
import { ProductDetailSheet } from './product-detail-sheet';
import { R2Panel } from './r2-panel';
import {
  PRODUCT_ORDER,
  inventoryCounts,
  productInventory,
  productLabel,
  productSummary,
  r2JurisdictionOf,
} from './products-model';

type WorkspaceData = {
  readonly catalog: CloudflareProductCatalog;
  readonly inventory: CloudflareInventoryResponse;
};

type DetailTarget = {
  readonly product: CloudflareProductId;
  readonly id: string;
  readonly jurisdiction?: R2Jurisdiction;
};

type ActionTarget = {
  readonly product: CloudflareProductId;
  readonly action: string;
  readonly resourceId?: string;
};

/** A readable label for one action id, without inventing capabilities. */
function actionLabel(action: string): string {
  return action.replaceAll('-', ' ').replace(/\b[a-z]/gu, (letter) => letter.toUpperCase());
}

/**
 * The Products tab: one panel per Cloudflare product over the product API.
 *
 * The inventory is read all at once so a failing product is visible next to
 * the healthy ones (the API answers partial), then each product pages on its
 * own with the cursor the API returned for it. R2 adds the key lifecycle; the
 * other products run their actions through one dialog.
 */
export function CloudflareProductsWorkspace({ account }: { account?: string }) {
  const load = useCallback(
    async (signal: AbortSignal): Promise<WorkspaceData> => {
      const scope = account !== undefined && account !== '' ? { account } : {};
      const [catalog, inventory] = await Promise.all([
        fetchCloudflareProducts(signal),
        fetchCloudflareInventory(scope, signal),
      ]);
      return { catalog, inventory };
    },
    [account],
  );
  const { resource, reload } = useApiResource(load);
  const [extra, setExtra] = useState<
    Partial<Record<CloudflareProductId, CloudflareProductInventory>>
  >({});
  const [loadingMore, setLoadingMore] = useState<CloudflareProductId | undefined>(undefined);
  const [pageError, setPageError] = useState<string | undefined>(undefined);
  const [detail, setDetail] = useState<DetailTarget | undefined>(undefined);
  const [action, setAction] = useState<ActionTarget | undefined>(undefined);
  const [selected, setSelected] = useState<CloudflareProductId>('r2');

  const refresh = () => {
    setExtra({});
    reload();
  };

  if (resource.status === 'loading')
    return <ApiLoadingState rows={6} label="Loading Cloudflare products" />;
  if (resource.status === 'error' && !resource.previous)
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  const data = resource.status === 'ready' ? resource.data : resource.previous!;

  const report = data.inventory;
  const counts = inventoryCounts(report);

  const entry = (id: CloudflareProductId): CloudflareProductInventory | undefined => {
    const base = productInventory(report, id);
    const more = extra[id];
    return base && more ? { ...more, resources: [...base.resources, ...more.resources] } : base;
  };

  const loadMore = async (id: CloudflareProductId) => {
    const current = entry(id);
    if (!current?.next) return;
    setLoadingMore(id);
    setPageError(undefined);
    try {
      const page = await fetchCloudflareProductPage(id, {
        ...(account !== undefined && account !== '' && { account }),
        cursor: current.next,
      });
      setExtra((previous) => {
        const accumulated = [...(previous[id]?.resources ?? []), ...page.resources];
        return { ...previous, [id]: { ...page, resources: accumulated } };
      });
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Unknown error');
    } finally {
      setLoadingMore(undefined);
    }
  };

  return (
    <div className="space-y-4">
      <section
        aria-label="Cloudflare products inventory"
        className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Products</h2>
            <StatusPill tone={report.partial ? 'warning' : 'good'}>
              {report.partial ? 'Partial result' : 'All products answered'}
            </StatusPill>
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {counts.ok}/{counts.products} products answered · {counts.resources} resources · account{' '}
            {report.account} ({report.accountId})
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={refresh}>
          Refresh products
        </Button>
      </section>

      {pageError && <p className="text-destructive text-xs">{pageError}</p>}

      {report.partial && (
        <div
          role="status"
          className="border-status-warning/25 bg-status-warning/5 rounded-md border px-3 py-2 text-sm"
        >
          <p className="font-medium">Some products failed</p>
          <p className="text-muted-foreground text-xs">
            {report.products
              .filter(({ state }) => state !== 'ok')
              .map(({ product, error }) => `${productLabel(product)}: ${error ?? 'disabled'}`)
              .join(' · ')}
          </p>
        </div>
      )}

      {resource.status === 'error' && <ApiErrorState message={resource.message} onRetry={reload} />}

      <Tabs value={selected} onValueChange={(value) => setSelected(value as CloudflareProductId)}>
        <TabsList aria-label="Cloudflare products" className="flex h-auto flex-wrap">
          {PRODUCT_ORDER.map((id) => (
            <TabsTrigger key={id} value={id}>
              {productLabel(id)}
            </TabsTrigger>
          ))}
        </TabsList>
        {PRODUCT_ORDER.map((id) => {
          const product = entry(id);
          const summary = productSummary(data.catalog, id);
          return (
            <TabsContent key={id} value={id} className="mt-4 space-y-4">
              <section aria-label={`${productLabel(id)} inventory`} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{productLabel(id)} resources</h3>
                  {summary && summary.actions.length > 0 && id !== 'r2' && (
                    <div className="flex flex-wrap gap-1.5">
                      {summary.actions.map((name) => (
                        <Button
                          key={name}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setAction({ product: id, action: name })}
                        >
                          {actionLabel(name)}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                {!product ? (
                  <EmptyState
                    title="No inventory answer"
                    description="The product API did not answer for this product."
                  />
                ) : product.state === 'failed' ? (
                  <div
                    role="alert"
                    className="border-status-danger/25 bg-status-danger/5 space-y-2 rounded-md border px-3 py-2"
                  >
                    <p className="text-sm font-medium">
                      This product failed; the others are intact.
                    </p>
                    <p className="text-muted-foreground text-xs break-words">{product.error}</p>
                    <Button type="button" size="sm" variant="outline" onClick={refresh}>
                      Retry
                    </Button>
                  </div>
                ) : product.state === 'disabled' ? (
                  <p className="text-muted-foreground text-sm" role="note">
                    Disabled: {product.disabledReason ?? 'not enabled by the catalog'}.
                  </p>
                ) : product.resources.length === 0 ? (
                  <EmptyState
                    title={`No ${productLabel(id)} resources`}
                    description="Cloudflare returned an empty page for this product."
                  />
                ) : (
                  <ul className="divide-y rounded-lg border bg-card text-sm">
                    {product.resources.map((entry) => (
                      <li key={entry.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{entry.name ?? entry.id}</p>
                          <p className="text-muted-foreground truncate text-xs">
                            {entry.kind} · {entry.id}
                          </p>
                        </div>
                        {Object.entries(entry.metadata ?? {})
                          .slice(0, 3)
                          .map(([name, value]) => (
                            <span key={name} className="text-muted-foreground text-xs">
                              {name}: {Array.isArray(value) ? value.join(', ') : String(value)}
                            </span>
                          ))}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`Open details for ${entry.name ?? entry.id}`}
                          onClick={() => {
                            const jurisdiction =
                              id === 'r2'
                                ? r2JurisdictionOf(entry.metadata?.Jurisdiction)
                                : undefined;
                            setDetail({
                              product: id,
                              id: entry.id,
                              ...(jurisdiction !== undefined && { jurisdiction }),
                            });
                          }}
                        >
                          Details
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {product?.next && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Load more ${productLabel(id)}`}
                    disabled={loadingMore !== undefined}
                    onClick={() => void loadMore(id)}
                  >
                    {loadingMore === id ? 'Loading…' : 'Load more'}
                  </Button>
                )}
              </section>
              {id === 'r2' ? (
                <R2Panel catalog={data.catalog} />
              ) : summary && summary.actions.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  This product has no actions in this deployment.
                </p>
              ) : null}
            </TabsContent>
          );
        })}
      </Tabs>

      {detail && (
        <ProductDetailSheet
          product={detail.product}
          id={detail.id}
          account={account}
          jurisdiction={detail.jurisdiction}
          onClose={() => setDetail(undefined)}
        />
      )}
      <ProductActionDialog
        product={action?.product ?? 'r2'}
        action={action?.action}
        resourceId={action?.resourceId}
        onClose={() => setAction(undefined)}
      />
    </div>
  );
}
