'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn, DataTableCellContext } from '@/components/data-table/types';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { capabilityLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';
import { cn } from '@/lib/utils';
import {
  actionFor,
  actionHref,
  actionLabels,
  bestConnection,
  categoryLabels,
  operationLabels,
  productNames,
  serviceStatusInfo,
  type ServiceRow,
} from './model';
import { ServiceCard } from './service-cards';
import { ServiceDetail } from './service-detail';

/** The desktop directory: one compact row per service, expanded on demand. */
export function ServiceTable({ rows, returnTo }: { rows: ServiceRow[]; returnTo: string }) {
  const columns = useMemo<DataTableColumn<ServiceRow>[]>(
    () => serviceColumns(returnTo),
    [returnTo],
  );

  return (
    <DataTable
      ariaLabel="Services"
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.capability}
      renderRowDetail={(row) => <ServiceDetail row={row} returnTo={returnTo} />}
      renderCard={(row, context) => <ServiceCard row={row} returnTo={returnTo} context={context} />}
      cardBreakpoint="lg"
      expandMode="single"
    />
  );
}

function ServiceNameCell({
  row,
  context,
}: {
  row: ServiceRow;
  context: DataTableCellContext<ServiceRow>;
}) {
  const detailId = `${context.row.id}-detail`;
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-expanded={context.expanded}
        aria-controls={detailId}
        aria-label={`${context.expanded ? 'Collapse' : 'Expand'} ${capabilityLabel(row.capability)}`}
        onClick={context.toggleExpanded}
      >
        <ChevronRight
          aria-hidden
          className={cn('transition-transform', context.expanded && 'rotate-90')}
        />
      </Button>
      <ServiceName row={row} />
    </div>
  );
}

function ServiceName({ row }: { row: ServiceRow }) {
  const names = productNames(row);
  const label = names.length === 1 ? names[0]! : capabilityLabel(row.capability);
  const product = serviceProduct(row.connections[0]!.connection.provider, row.capability);
  // The provider console is already linked from the page heading.
  if (!product.ownUrl) return <span className="font-medium">{label}</span>;
  return (
    <a
      href={product.url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-medium hover:underline"
    >
      {label}
      <ArrowUpRight className="size-3" aria-hidden />
    </a>
  );
}

function Operations({ row }: { row: ServiceRow }) {
  const extra = row.operations.filter((operation) => operation !== 'inventory');
  if (!extra.length) return null;
  return (
    <span className="text-muted-foreground block text-xs">
      {extra.map((operation) => operationLabels[operation]).join(' · ')}
    </span>
  );
}

function Accounts({ row }: { row: ServiceRow }) {
  const { accounts, configuredAccounts } = row;
  const title = `Configured: ${configuredAccounts.join(', ') || 'none'} · Known: ${accounts.join(', ')}`;
  const label = !configuredAccounts.length
    ? 'None'
    : configuredAccounts.length <= 2 && configuredAccounts.length === accounts.length
      ? configuredAccounts.join(', ')
      : `${configuredAccounts.length} of ${accounts.length}`;
  return (
    <span
      title={title}
      className={cn('text-sm', !configuredAccounts.length && 'text-muted-foreground')}
    >
      {label}
    </span>
  );
}

function Status({ row }: { row: ServiceRow }) {
  const info = serviceStatusInfo(row);
  return (
    <div className="max-w-60 space-y-0.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusPill tone={info.tone}>{info.label}</StatusPill>
        {row.connections.length > 1 && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {row.ready}/{row.connections.length} ready
          </span>
        )}
      </div>
      <p className="text-muted-foreground truncate text-xs" title={row.reason}>
        {row.reason}
      </p>
    </div>
  );
}

function Action({ row, returnTo }: { row: ServiceRow; returnTo: string }) {
  const action = actionFor(row.status);
  return (
    <Button size="sm" variant={action === 'open' ? 'outline' : 'default'} asChild>
      <Link href={actionHref(action, bestConnection(row).connection, returnTo)}>
        {actionLabels[action]}
      </Link>
    </Button>
  );
}

function serviceColumns(returnTo: string): DataTableColumn<ServiceRow>[] {
  return [
    {
      id: 'service',
      header: 'Service',
      thClassName: 'w-64',
      cell: (row, context) => <ServiceNameCell row={row} context={context} />,
    },
    {
      id: 'category',
      header: 'Category',
      thClassName: 'w-24',
      cell: (row) => <span className="text-muted-foreground">{categoryLabels[row.category]}</span>,
    },
    {
      id: 'capability',
      header: 'Capability',
      thClassName: 'w-36',
      cell: (row) => (
        <>
          <span className="text-sm">{capabilityLabel(row.capability)}</span>
          <Operations row={row} />
        </>
      ),
    },
    {
      id: 'configured',
      header: 'Configured',
      thClassName: 'w-36',
      cell: (row) => <Accounts row={row} />,
    },
    {
      id: 'status',
      header: 'Status',
      thClassName: 'w-64',
      cell: (row) => <Status row={row} />,
    },
    {
      id: 'action',
      header: 'Action',
      align: 'end',
      thClassName: 'w-24',
      cell: (row) => <Action row={row} returnTo={returnTo} />,
    },
  ];
}
