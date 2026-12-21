'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Provider as ProviderEntry, QuotaReport } from '@/lib/control-api';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchProviders, fetchQuotas } from '@/lib/control-api';
import { credentialsScopeHref } from '@/lib/control-links';
import {
  loadConnections,
  type Connection,
  type ConnectionDirectory,
} from '@/features/connections/model';
import { CloudflareAccounts } from './accounts-tab';
import { CloudflareApiTokens } from './api-tokens-tab';
import { CloudflareProductsWorkspace } from './products-workspace';
import { CloudflareServices } from './services-tab';

type WorkspaceData = {
  providers: ProviderEntry[];
  quotas: QuotaReport[];
  directory: ConnectionDirectory;
};

type CloudflareTab = 'accounts' | 'tokens' | 'services' | 'products';

/**
 * The Cloudflare workspace: Accounts, API tokens and Services in the
 * Cloudflare sense, plus the Cloudflare products inventory. The tabs are
 * URL-addressable so a Playwright spec (and an operator) can open one directly.
 */
export function CloudflareWorkspace({ initialTab = 'accounts' }: { initialTab?: CloudflareTab }) {
  const router = useRouter();
  const [tab, setTab] = useState<CloudflareTab>(initialTab);
  const load = useCallback(async (signal: AbortSignal): Promise<WorkspaceData> => {
    const [providers, quotas, directory] = await Promise.all([
      fetchProviders(signal),
      fetchQuotas(undefined, signal).catch(() => []),
      loadConnections(signal),
    ]);
    return { providers, quotas, directory };
  }, []);
  const { resource, reload } = useApiResource(load);
  const data =
    resource.status === 'ready'
      ? resource.data
      : resource.status === 'error'
        ? resource.previous
        : undefined;
  return (
    <>
      <ControlHeader
        section="Cloudflare"
        trail={[
          { label: 'Connections', href: '/connections' },
          { label: 'Providers', href: '/connections/providers' },
          { label: 'Cloudflare' },
        ]}
      />
      <Main className="space-y-6">
        <PageHeading
          title="Cloudflare"
          description="Accounts, API tokens, Services and Products."
        />
        {resource.status === 'loading' && (
          <ApiLoadingState rows={4} label="Loading Cloudflare workspace" />
        )}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {data && (
          <Tabs value={tab} onValueChange={(value) => setTab(value as CloudflareTab)}>
            <div className="flex flex-wrap items-center gap-3 border-b pb-3">
              <TabsList aria-label="Cloudflare workspace">
                <TabsTrigger value="accounts">Accounts</TabsTrigger>
                <TabsTrigger value="tokens">API tokens</TabsTrigger>
                <TabsTrigger value="services">Services</TabsTrigger>
                <TabsTrigger value="products">Products</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="accounts" className="mt-4">
              <CloudflareAccounts
                provider={data.providers.find((entry) => entry.name === 'cloudflare')}
                directory={data.directory}
                quotas={data.quotas}
                initiallyAdding={false}
                reload={reload}
                onConnectToken={() => setTab('tokens')}
              />
            </TabsContent>
            <TabsContent value="tokens" className="mt-4">
              <CloudflareApiTokens reload={reload} directory={data.directory} />
            </TabsContent>
            <TabsContent value="services" className="mt-4">
              <CloudflareServices
                directory={data.directory}
                onConnectToken={() => setTab('tokens')}
                onOpenService={(connection: Connection) =>
                  router.push(credentialsScopeHref(connection))
                }
              />
            </TabsContent>
            <TabsContent value="products" className="mt-4">
              <CloudflareProductsWorkspace />
            </TabsContent>
          </Tabs>
        )}
      </Main>
    </>
  );
}
