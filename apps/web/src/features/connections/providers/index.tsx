'use client';

import { Suspense, useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CircleHelp, Gauge, Layers3, Search, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { DataTable } from '@/components/data-table/data-table';
import { statusText, type StatusTone } from '@/components/status-pill';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  CAPABILITIES,
  fetchProviders,
  fetchQuotas,
  type Capability,
  type Provider,
  type QuotaReport,
} from '@/lib/control-api';
import {
  capabilityLabel,
  providerLabel,
  quotaLabels,
  quotaState,
  type QuotaState,
} from '@/lib/operations-display';
import {
  providerQuotaInventory,
  summarizeQuotas,
  type ProviderQuotaInventory,
} from '@/lib/provider-quotas';
import { serviceProduct } from '@/lib/service-catalog';
import { cn } from '@/lib/utils';
import { loadConnections, type ConnectionDirectory } from '../model';
import { accountNames, providerConnections, serviceCoverage } from './data';
import { updateQuery } from './path';
import { providerColumns } from './provider-columns';

type DirectoryData = {
  providers: Provider[];
  quotas: QuotaReport[];
  directory: ConnectionDirectory;
};

export function ProviderDirectory() {
  const load = useCallback(async (signal: AbortSignal): Promise<DirectoryData> => {
    const [providers, quotas, directory] = await Promise.all([
      fetchProviders(signal),
      fetchQuotas(undefined, signal),
      loadConnections(signal),
    ]);
    return { providers, quotas, directory };
  }, []);
  const { resource, reload } = useApiResource(load);
  return (
    <>
      <ControlHeader section="Providers" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Providers"
          description="Accounts and service coverage for every provider."
        />
        {resource.status === 'loading' && <ApiLoadingState rows={4} label="Loading providers" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <Suspense fallback={<ApiLoadingState rows={4} label="Loading provider directory" />}>
            <ProviderTable {...resource.data} reload={reload} />
          </Suspense>
        )}
      </Main>
    </>
  );
}

function ProviderTable({
  providers,
  quotas,
  directory,
  reload,
}: DirectoryData & { reload: () => void }) {
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [capability, setCapability] = useState<Capability | 'all'>(
    (params.get('capability') as Capability | null) ?? 'all',
  );
  const [configuration, setConfiguration] = useState('all');
  const [quota, setQuota] = useState('all');
  const providerFilter = params.get('provider');
  const entries = useMemo(() => providerQuotaInventory(providers, quotas), [providers, quotas]);
  const withCredentials = useMemo(
    () =>
      new Set(
        directory.connections
          .filter(({ configured }) => configured)
          .map(({ provider }) => provider),
      ),
    [directory.connections],
  );
  const term = query.trim().toLowerCase();

  const rows = useMemo(
    () =>
      entries.filter(({ provider }) => {
        if (providerFilter && provider.name !== providerFilter) return false;
        if (capability !== 'all' && !provider.capabilities.includes(capability)) return false;
        const hasConnection = withCredentials.has(provider.name);
        if (configuration !== 'all' && hasConnection !== (configuration === 'configured'))
          return false;
        if (
          quota !== 'all' &&
          !quotas.some(
            (report) => report.provider === provider.name && quotaState(report) === quota,
          )
        )
          return false;
        const accounts = accountNames(directory, provider.name);
        return [
          provider.name,
          providerLabel(provider.name),
          ...provider.capabilities.flatMap((item) => {
            const product = serviceProduct(provider.name, item);
            return [product.name, product.aliases, item];
          }),
          ...accounts,
        ].some((value) => value.toLowerCase().includes(term));
      }),
    [
      entries,
      providerFilter,
      capability,
      configuration,
      quota,
      term,
      directory,
      quotas,
      withCredentials,
    ],
  );

  const tableRows = useMemo(
    () =>
      rows.map(({ provider }) => {
        const accounts = accountNames(directory, provider.name);
        const { ready, total } = serviceCoverage(provider, directory);
        const connections = providerConnections(directory, provider.name);
        return {
          provider,
          accounts,
          ready,
          total,
          connections,
        };
      }),
    [rows, directory],
  );

  const columns = useMemo(() => providerColumns(capability, reload), [capability, reload]);

  const clearFilters = () => {
    setQuery('');
    setCapability('all');
    setConfiguration('all');
    setQuota('all');
    updateQuery({ provider: null, capability: null });
  };

  return (
    <div className="space-y-4">
      <ProviderInventorySummary entries={entries} configured={withCredentials.size} />
      {providerFilter && (
        <Button asChild variant="outline">
          <Link href="/connections/providers">Show all providers</Link>
        </Button>
      )}
      <div className="rounded-lg border bg-card p-3.5 sm:p-4">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-44 grow">
            <Search
              className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
              aria-hidden
            />
            <Input
              type="search"
              id="provider-search"
              aria-label="Search providers, products, or accounts"
              placeholder="Search providers, products, or accounts…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="ps-9"
            />
          </div>
          <Select
            value={capability}
            onValueChange={(value) => {
              setCapability(value as Capability | 'all');
              updateQuery({ capability: value === 'all' ? null : value });
            }}
          >
            <SelectTrigger aria-label="Filter by capability" className="grow sm:grow-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All capabilities</SelectItem>
              {CAPABILITIES.map((item) => (
                <SelectItem key={item} value={item}>
                  {capabilityLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={configuration} onValueChange={setConfiguration}>
            <SelectTrigger aria-label="Filter by configuration" className="grow sm:grow-0">
              <SlidersHorizontal />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any configuration</SelectItem>
              <SelectItem value="configured">Configured</SelectItem>
              <SelectItem value="unconfigured">Not configured</SelectItem>
            </SelectContent>
          </Select>
          <Select value={quota} onValueChange={setQuota}>
            <SelectTrigger aria-label="Filter by quota" className="grow sm:grow-0">
              <Gauge /> <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any quota status</SelectItem>
              {(Object.keys(quotaLabels) as QuotaState[]).map((state) => (
                <SelectItem key={state} value={state}>
                  {quotaLabels[state]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(query || capability !== 'all' || configuration !== 'all' || quota !== 'all') && (
            <Button variant="ghost" onClick={clearFilters}>
              Reset
            </Button>
          )}
        </div>
        <div className="text-muted-foreground mt-3 flex flex-wrap justify-between gap-2 text-xs">
          <p role="status">
            {rows.length} of {providers.length} providers
          </p>
          <p>Automatic routing skips unknown allowance and exhausted accounts.</p>
        </div>
      </div>

      {rows.length ? (
        <DataTable columns={columns} rows={tableRows} getRowKey={(row) => row.provider.name} />
      ) : (
        <EmptyState
          title="No matching providers"
          description="Try a different search or filter."
          action={
            <Button variant="outline" onClick={clearFilters}>
              Reset filters
            </Button>
          }
        />
      )}
    </div>
  );
}

function ProviderInventorySummary({
  entries,
  configured,
}: {
  entries: ProviderQuotaInventory[];
  configured: number;
}) {
  const accounts = entries.flatMap((entry) => entry.accounts);
  const quota = summarizeQuotas(
    accounts.flatMap((account) => account.quotas.map(({ report }) => report)),
  );
  const metrics = [
    {
      title: 'Configured providers',
      value: `${configured}/${entries.length}`,
      hint: `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} in inventory`,
      icon: Layers3,
      tone: 'primary',
    },
    {
      title: 'Measured quotas',
      value: `${quota.measured}/${quota.total}`,
      hint: `${quota.counts.available} available`,
      icon: Gauge,
      tone: 'good',
    },
    {
      title: 'Quotas to review',
      value: quota.counts.low + quota.counts.exhausted,
      hint: `${quota.counts.low} low · ${quota.counts.exhausted} exhausted`,
      icon: TriangleAlert,
      tone: quota.counts.exhausted > 0 ? 'danger' : quota.counts.low > 0 ? 'warning' : 'neutral',
    },
    {
      title: 'Without measurements',
      value: quota.counts.unknown + quota.counts.missing,
      hint: `${quota.counts.unknown} unknown · ${quota.counts.missing} missing`,
      icon: CircleHelp,
      tone: 'neutral',
    },
  ] satisfies {
    title: string;
    value: string | number;
    hint: string;
    icon: typeof Gauge;
    tone: StatusTone;
  }[];

  return (
    <dl className="grid grid-cols-2 gap-2.5 xl:grid-cols-4" aria-label="Provider inventory summary">
      {metrics.map(({ title, value, hint, icon: Icon, tone }) => (
        <div key={title} className="bg-card min-w-0 rounded-lg border p-3 sm:p-4">
          <dt className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <Icon aria-hidden className={cn('size-3.5 shrink-0', statusText[tone])} /> {title}
          </dt>
          <dd className="mt-2 text-xl leading-tight font-semibold tracking-tight tabular-nums sm:text-2xl">
            {value}
          </dd>
          <dd className="text-muted-foreground mt-1 text-xs">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}
