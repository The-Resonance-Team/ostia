'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AdapterSurface } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { ScopeSelect } from '@/components/scope-select';
import { Card, CardContent } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchAdapterSurfaces } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import { InventoryScope } from './inventory-scope';

function setScope(next: Record<string, string>) {
  window.history.replaceState(null, '', scopedHref('/inventory', next));
}

export function Inventory() {
  return (
    <>
      <ControlHeader section="Inventory" />
      <Main className="space-y-5">
        <PageHeading
          title="Resource Inventory"
          description="Inspect resources at a provider and open operations in the same account."
        />
        <Suspense fallback={<ApiLoadingState label="Loading inventory" />}>
          <InventoryData />
        </Suspense>
      </Main>
    </>
  );
}

function InventoryData() {
  const { resource, reload } = useApiResource(fetchAdapterSurfaces);
  if (resource.status === 'loading') return <ApiLoadingState label="Loading inventory scopes" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  return <InventoryWorkspace surfaces={resource.data} />;
}

function InventoryWorkspace({ surfaces }: { surfaces: AdapterSurface[] }) {
  const params = useSearchParams();
  const providers = [...new Set(surfaces.map(({ provider }) => provider))];
  const provider =
    providers.find((value) => value === params.get('provider')) ??
    surfaces.find(({ configured, inventory }) => configured && inventory === 'remote')?.provider ??
    providers[0];
  const providerSurfaces = surfaces.filter((entry) => entry.provider === provider);
  const accounts = [...new Set(providerSurfaces.map(({ account }) => account))];
  const account = accounts.find((value) => value === params.get('account')) ?? accounts[0];
  const choices = providerSurfaces.filter((entry) => entry.account === account);
  const scope =
    choices.find(({ capability }) => capability === params.get('capability')) ??
    choices.find(({ configured, inventory }) => configured && inventory === 'remote') ??
    choices[0];
  if (!scope)
    return (
      <EmptyState
        title="No inventory scopes"
        description="Register a provider with Control to inspect its resources."
      />
    );
  const { capability } = scope;
  return (
    <>
      <Card>
        <CardContent className="grid gap-3 pt-5 sm:grid-cols-3">
          <ScopeSelect
            id="inventory-provider"
            label="Provider"
            value={provider ?? ''}
            options={providers.map((value) => ({ value, label: providerLabel(value) }))}
            onChange={(value) => setScope({ provider: value })}
          />
          <ScopeSelect
            id="inventory-account"
            label="Account"
            value={account ?? ''}
            options={accounts.map((value) => ({ value, label: value }))}
            onChange={(value) => setScope({ provider: scope.provider, account: value, capability })}
          />
          <ScopeSelect
            id="inventory-capability"
            label="Capability"
            value={capability}
            options={choices.map(({ capability: value }) => ({
              value,
              label: capabilityLabel(value),
            }))}
            onChange={(value) =>
              setScope({ provider: scope.provider, account: scope.account, capability: value })
            }
          />
        </CardContent>
      </Card>
      <InventoryScope
        key={JSON.stringify([scope.provider, scope.account, capability])}
        scope={scope}
      />
    </>
  );
}
