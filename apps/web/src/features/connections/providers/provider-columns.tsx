'use client';

import Link from 'next/link';
import type { CloudflareConnectionStatus } from '@ostia/contracts';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill, statusText } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import type { DataTableColumn } from '@/components/data-table/types';
import type { Capability, Provider } from '@/lib/control-api';
import {
  connectionGroupStatus,
  connectionStatusCounts,
  connectionStatusRank,
  statusSummary,
  worstConnectionStatus,
} from '@/lib/connection-status';
import { cloudflareConnectionHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { cn } from '@/lib/utils';
import type { providerConnections } from './data';
import { cloudflarePrimaryCoverage } from './cloudflare-coverage';
import { providerDetailHref } from './path';
import { VerifyProviderAccess } from './verify-access';

export type ProviderTableRow = {
  provider: Provider;
  accounts: string[];
  ready: number;
  total: number;
  connections: ReturnType<typeof providerConnections>;
  cloudflare?: CloudflareConnectionStatus;
};

/** The status pill's breakdown, one compact chip per state, worst first. */
function AccessBreakdown({ connections }: { connections: ProviderTableRow['connections'] }) {
  const counts = connectionStatusCounts(connections);
  if (!counts.length)
    return <span className="text-muted-foreground text-xs">No account or service</span>;
  return (
    <ul className="flex max-w-64 flex-wrap gap-x-2.5 gap-y-1" aria-label="Access by status">
      {counts.map(({ status, label, tone, count }) => (
        <li key={status} className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
          <span aria-hidden className={cn('size-1.5 rounded-full bg-current', statusText[tone])} />
          <span className={cn('tabular-nums', statusText[tone])}>{count}</span>
          <span className="text-muted-foreground">{label}</span>
        </li>
      ))}
    </ul>
  );
}

export function providerColumns(
  capability: Capability | 'all',
  reload: () => void,
): DataTableColumn<ProviderTableRow>[] {
  return [
    {
      id: 'provider',
      header: 'Provider',
      value: ({ provider }) => providerLabel(provider.name),
      sortable: true,
      tdClassName: 'max-w-72 whitespace-normal',
      cell: ({ provider }) => (
        <span className="flex items-center gap-2 font-medium">
          <ProviderLogo provider={provider.name} compact />
          {providerLabel(provider.name)}
        </span>
      ),
    },
    {
      id: 'accounts',
      header: 'Accounts',
      align: 'end',
      value: ({ accounts }) => accounts.length,
      sortable: true,
      tdClassName: 'tabular-nums',
      cell: ({ accounts }) => accounts.length,
    },
    {
      id: 'services',
      header: 'Services configured',
      value: ({ ready, total }) => (total ? ready / total : 0),
      sortable: true,
      tdClassName: 'tabular-nums',
      cell: ({ ready, total }) => `${ready}/${total}`,
    },
    {
      id: 'status',
      header: 'Status',
      value: ({ connections, cloudflare }) => {
        const coverage = cloudflarePrimaryCoverage(cloudflare, connections);
        const worst = coverage
          ? (coverage.worst ?? 'unverified')
          : worstConnectionStatus(connections);
        return worst ? connectionStatusRank(worst) : Number.MAX_SAFE_INTEGER;
      },
      sortable: true,
      tdClassName: 'whitespace-normal',
      cell: ({ connections, cloudflare }) => {
        const coverage = cloudflarePrimaryCoverage(cloudflare, connections);
        const info = coverage?.badge ?? connectionGroupStatus(connections);
        return (
          <span title={coverage?.summary ?? statusSummary(connections)}>
            <StatusPill tone={info?.tone ?? 'neutral'}>{info?.label ?? 'No services'}</StatusPill>
          </span>
        );
      },
    },
    {
      id: 'access',
      header: 'Access',
      tdClassName: 'whitespace-normal',
      cell: ({ connections, cloudflare }) => {
        const coverage = cloudflarePrimaryCoverage(cloudflare, connections);
        return coverage ? (
          <span className="text-muted-foreground text-xs">
            {coverage.primaryCount ? coverage.summary : 'Choose a primary account in API tokens'}
          </span>
        ) : (
          <AccessBreakdown connections={connections} />
        );
      },
    },
    {
      id: 'action',
      header: 'Action',
      align: 'end',
      cell: ({ provider, connections }) => (
        <div className="flex flex-wrap justify-end gap-2">
          {connections.some(({ configured, checkSupported }) => configured && checkSupported) && (
            <VerifyProviderAccess provider={provider.name} onChecked={reload} />
          )}
          <Button asChild size="sm" variant="outline">
            <Link href={providerDetailHref(provider.name)}>Open</Link>
          </Button>
          <Button asChild size="sm">
            <Link
              href={
                provider.name === 'cloudflare'
                  ? cloudflareConnectionHref
                  : providerDetailHref(provider.name, {
                      tab: 'accounts',
                      add: '1',
                      capability: capability === 'all' ? undefined : capability,
                    })
              }
            >
              Connect
            </Link>
          </Button>
        </div>
      ),
    },
  ];
}
