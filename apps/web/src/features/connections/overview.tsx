import Link from 'next/link';
import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn } from '@/components/data-table/types';
import { ProviderLogo } from '@/components/provider-logo';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { providerDetailHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { accountGroups, connectionStatus, type ConnectionDirectory } from './model';

type ProviderCoverage = {
  provider: ConnectionDirectory['providers'][number];
  accounts: number;
  ready: number;
  total: number;
};

const accountsHref = (provider: ProviderCoverage['provider']) =>
  providerDetailHref(provider, { tab: 'accounts' });

const servicesHref = (provider: ProviderCoverage['provider']) =>
  providerDetailHref(provider, { tab: 'services' });

const coverageColumns: DataTableColumn<ProviderCoverage>[] = [
  {
    id: 'provider',
    header: 'Provider',
    value: (row) => providerLabel(row.provider),
    sortable: true,
    cell: (row) => (
      <Link
        href={accountsHref(row.provider)}
        className="flex items-center gap-2 font-medium hover:underline"
      >
        <ProviderLogo provider={row.provider} compact />
        {providerLabel(row.provider)}
      </Link>
    ),
  },
  {
    id: 'accounts',
    header: 'Accounts',
    align: 'end',
    value: (row) => row.accounts,
    sortable: true,
    tdClassName: 'text-muted-foreground tabular-nums',
    cell: (row) => `${row.accounts} ${row.accounts === 1 ? 'account' : 'accounts'}`,
  },
  {
    id: 'services',
    header: 'Service connections',
    align: 'end',
    value: (row) => (row.total ? row.ready / row.total : 0),
    sortable: true,
    cell: (row) => (
      <Link href={servicesHref(row.provider)} className="hover:underline">
        {row.ready}/{row.total} service connections configured
      </Link>
    ),
  },
];

const coverageCard = (row: ProviderCoverage) => (
  <div className="space-y-1 rounded-lg border p-3 text-sm">
    <Link
      href={accountsHref(row.provider)}
      className="flex items-center gap-2 font-medium hover:underline"
    >
      <ProviderLogo provider={row.provider} compact />
      {providerLabel(row.provider)}
    </Link>
    <p className="text-muted-foreground text-xs">
      {row.accounts} {row.accounts === 1 ? 'account' : 'accounts'} ·{' '}
      <Link href={servicesHref(row.provider)} className="hover:underline">
        {row.ready}/{row.total} service connections configured
      </Link>
    </p>
  </div>
);

export function ConnectionOverview({ directory }: { directory: ConnectionDirectory }) {
  const { accounts, connections, providers } = directory;
  const managedAccounts = accountGroups(accounts, connections).filter(
    ({ account, hasCredentials }) =>
      account.account !== 'default' || account.email || account.note || hasCredentials,
  );
  const checked = connections.filter(
    (connection) => connectionStatus(connection) === 'verified',
  ).length;
  const configured = connections.filter((connection) => connection.configured).length;
  const attention = connections.filter((connection) =>
    ['rejected', 'unavailable'].includes(connectionStatus(connection)),
  ).length;
  const needingSetup = managedAccounts.filter((group) => group.configured === 0).length;
  const coverage = useMemo<ProviderCoverage[]>(
    () =>
      providers.map((provider) => {
        const services = connections.filter((row) => row.provider === provider);
        return {
          provider,
          accounts: managedAccounts.filter(({ account }) => account.provider === provider).length,
          ready: services.filter((row) => row.configured).length,
          total: services.length,
        };
      }),
    [providers, managedAccounts, connections],
  );
  const cards = [
    {
      name: 'Provider accounts',
      count: managedAccounts.length,
      url: '/connections/providers',
      description: `${providers.length} providers`,
    },
    {
      name: 'Services configured',
      count: configured,
      description: `${checked} with verified access`,
    },
    {
      name: 'Accounts needing setup',
      count: needingSetup,
      description: 'Accounts missing required credential fields',
    },
    {
      name: 'Checks to review',
      count: attention,
      description: 'Rejected or unavailable provider checks',
    },
  ];
  return (
    <>
      {directory.verificationUnavailable && (
        <p role="status" className="text-muted-foreground text-sm">
          Access check history is currently unavailable.
        </p>
      )}
      <section aria-label="Connection status" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ name, count, url, description }) => (
          <Card key={name} className="gap-2">
            <CardHeader>
              <CardTitle>
                {url ? (
                  <Link
                    href={url}
                    className="flex items-center justify-between gap-2 hover:underline"
                  >
                    {name}
                    <ArrowRight className="size-4" aria-hidden />
                  </Link>
                ) : (
                  name
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">{count}</p>
              <p className="text-muted-foreground text-xs">{description}</p>
            </CardContent>
          </Card>
        ))}
      </section>
      <Card>
        <CardHeader>
          <CardTitle id="coverage-heading">Coverage by provider</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            ariaLabelledBy="coverage-heading"
            columns={coverageColumns}
            rows={coverage}
            getRowKey={(row) => row.provider}
            initialSorting={[{ id: 'provider', desc: false }]}
            renderCard={coverageCard}
            frame="plain"
            empty="No provider connections recorded."
          />
        </CardContent>
      </Card>
    </>
  );
}
