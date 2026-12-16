'use client';

import { Suspense, useCallback, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import type { ProviderName } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ControlHeader } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchProviders, fetchQuotas, type Provider, type QuotaReport } from '@/lib/control-api';
import { providerDetailHref, providerDetailPath } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { AccountDetail } from '../account-detail';
import { ConnectionActivity } from '../activity';
import { CredentialEditor } from '../credential-editor';
import { accountHref, loadConnections, sameAccount, type ConnectionDirectory } from '../model';
import { ProviderAccounts } from './accounts-tab';
import { ProviderHeading } from './provider-heading';
import { CloudflareConnection } from './cloudflare-connection';
import { updateQuery } from './path';
import { ProviderServices } from './services-tab';

type DetailData = {
  providers: Provider[];
  quotas: QuotaReport[];
  directory: ConnectionDirectory;
};

type ProviderTab = 'accounts' | 'services' | 'tokens';

/** Connections → Providers → one Provider, with its Accounts and Services tabs. */
export function ProviderDetail({ providerName }: { providerName: ProviderName }) {
  return (
    <Suspense fallback={<ApiLoadingState rows={4} label="Loading provider" />}>
      <ProviderDetailParams key={providerName} providerName={providerName} />
    </Suspense>
  );
}

function ProviderDetailParams({ providerName }: { providerName: ProviderName }) {
  const params = useSearchParams();
  const tab = params.get('tab');
  const initialTab =
    tab === 'services' || (tab === 'tokens' && providerName === 'cloudflare') ? tab : 'accounts';
  const load = useCallback(async (signal: AbortSignal): Promise<DetailData> => {
    const [providers, quotas, directory] = await Promise.all([
      fetchProviders(signal),
      fetchQuotas(undefined, signal).catch(() => []),
      loadConnections(signal),
    ]);
    return { providers, quotas, directory };
  }, []);
  const { resource, reload, pending } = useApiResource(load);
  const data =
    resource.status === 'ready'
      ? resource.data
      : resource.status === 'error'
        ? resource.previous
        : undefined;
  return (
    <>
      <ControlHeader
        section={providerLabel(providerName)}
        trail={[
          { label: 'Connections', href: '/connections' },
          { label: 'Providers', href: '/connections/providers' },
        ]}
      />
      <Main className="space-y-6">
        {resource.status === 'loading' && <ApiLoadingState rows={4} label="Loading provider" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {data &&
          (() => {
            const provider = data.providers.find((entry) => entry.name === providerName);
            if (!provider)
              return (
                <EmptyState
                  title="Provider unavailable"
                  description="Choose a provider from Connections → Providers in the sidebar."
                  action={
                    <Button asChild variant="outline">
                      <Link href="/connections/providers">Open Providers</Link>
                    </Button>
                  }
                />
              );
            return (
              <ProviderWorkspace
                key={params.toString()}
                provider={provider}
                quotas={data.quotas}
                directory={data.directory}
                initialTab={initialTab}
                capability={params.get('capability') ?? undefined}
                account={params.get('account') ?? undefined}
                addAccount={params.get('add') === '1'}
                activity={params.get('activity') === '1'}
                manage={params.get('manage') === '1'}
                returnTo={params.get('returnTo') ?? undefined}
                pending={pending}
                reload={reload}
              />
            );
          })()}
      </Main>
    </>
  );
}

function ProviderWorkspace({
  provider,
  quotas,
  directory,
  initialTab,
  capability,
  account,
  addAccount,
  activity,
  manage,
  returnTo,
  pending,
  reload,
}: {
  provider: Provider;
  quotas: QuotaReport[];
  directory: ConnectionDirectory;
  initialTab: ProviderTab;
  capability?: string;
  account?: string;
  addAccount: boolean;
  activity: boolean;
  manage: boolean;
  returnTo?: string;
  pending: boolean;
  reload: () => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const providerQuotas = quotas.filter((entry) => entry.provider === provider.name);
  const scope = { provider: provider.name, account, capability };
  const selectedAccount = directory.accounts.find((entry) => sameAccount(scope, entry));
  const connection = directory.connections.find(
    (entry) =>
      entry.provider === provider.name &&
      entry.account === account &&
      entry.capability === capability,
  );
  const accountBack =
    selectedAccount && activity ? accountHref(selectedAccount) : providerDetailHref(provider.name);
  const providerPath = providerDetailPath(provider.name);
  const safeReturn =
    returnTo === providerPath || returnTo?.startsWith(`${providerPath}?`) ? returnTo : undefined;
  return (
    <>
      <ProviderHeading
        provider={provider}
        directory={directory}
        providerQuotas={providerQuotas}
        showVerify={!(tab === 'services' && account && capability)}
        activity={activity}
        reload={reload}
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as ProviderTab);
          updateQuery({
            tab: value === 'accounts' ? null : value,
            account: null,
            add: null,
            capability: null,
            activity: null,
            manage: null,
            returnTo: null,
          });
        }}
      >
        <div className="flex flex-wrap items-center gap-3 border-b pb-3">
          <TabsList aria-label="Provider workspace">
            <TabsTrigger value="accounts">Accounts</TabsTrigger>
            <TabsTrigger value="services">Services</TabsTrigger>
            {provider.name === 'cloudflare' && <TabsTrigger value="tokens">API tokens</TabsTrigger>}
          </TabsList>
        </div>
        <TabsContent value="accounts" className="mt-4">
          {activity || manage ? (
            <div className="space-y-4">
              {(activity || !selectedAccount) && (
                <BackLink
                  href={accountBack}
                  label={selectedAccount && activity ? 'Account details' : 'All accounts'}
                />
              )}
              {activity ? (
                <ConnectionActivity directory={directory} scope={scope} />
              ) : selectedAccount ? (
                <AccountDetail account={selectedAccount} directory={directory} reload={reload} />
              ) : pending ? (
                <ApiLoadingState label="Loading account" rows={2} />
              ) : (
                <EmptyState
                  title="Account unavailable"
                  description="Choose an account from this provider."
                />
              )}
            </div>
          ) : (
            <ProviderAccounts
              provider={provider}
              directory={directory}
              quotas={providerQuotas}
              capability={capability}
              account={account}
              initiallyAdding={addAccount}
              reload={reload}
            />
          )}
        </TabsContent>
        <TabsContent value="services" className="mt-4">
          {account && capability ? (
            <div className="space-y-4">
              <BackLink
                href={safeReturn ?? providerDetailHref(provider.name, { tab: 'services' })}
                label="Back"
              />
              {connection ? (
                <CredentialEditor connection={connection} reload={reload} />
              ) : pending ? (
                <ApiLoadingState label="Loading credentials" rows={2} />
              ) : (
                <EmptyState
                  title="Connection unavailable"
                  description="Choose an account and service from this provider."
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {capability && (
                <BackLink
                  href={providerDetailHref(provider.name, { tab: 'services' })}
                  label="All services"
                />
              )}
              <ProviderServices
                provider={provider}
                directory={directory}
                capability={capability}
                reload={reload}
              />
            </div>
          )}
        </TabsContent>
        {provider.name === 'cloudflare' && (
          <TabsContent value="tokens" className="mt-4">
            <CloudflareConnection reload={reload} directory={directory} />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={href}>
        <ArrowLeft aria-hidden /> {label}
      </Link>
    </Button>
  );
}
