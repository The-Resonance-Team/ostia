'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { RoutingReadiness } from '@ostia/contracts';
import { StatusPill } from '@/components/status-pill';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn } from '@/components/data-table/types';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { ApiResource } from '@/hooks/use-api-resource';
import type { PinState, Provider } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import { serviceStatusInfo, STATUS_ORDER, type ServiceRow, type SourceState } from '../model';
import { LoadError, StaleNote } from './resource-note';
import { AnalyticsLink, BlockedOperations, HeadroomCell, ProviderIcons } from './service-cells';

/** Errors first; Disabled is setup state, not a failure, so it sits below unmeasured. */
const isErrorRow = (row: ServiceRow) => row.status === 'blocked' || row.status === 'unmeasured';

const columns: DataTableColumn<ServiceRow>[] = [
  {
    id: 'service',
    header: 'Service',
    cell: (row) => <ServiceLink capability={row.capability} />,
    value: (row) => capabilityLabel(row.capability),
    sortable: true,
    thClassName: 'ps-3',
    tdClassName: 'ps-3',
  },
  {
    id: 'status',
    header: 'Status',
    cell: (row) => <ServiceStatus row={row} />,
    value: (row) => STATUS_ORDER[row.status],
    sortable: true,
  },
  {
    id: 'providers',
    header: 'Providers',
    cell: (row) => <ProviderIcons providers={row.providers} />,
  },
  {
    id: 'headroom',
    header: 'Headroom',
    cell: (row) => <HeadroomCell summary={row.headroom} />,
    value: (row) => (row.headroom.state === 'measured' ? row.headroom.percent : undefined),
    sortable: true,
  },
  {
    id: 'blocked',
    header: 'Blocked operations',
    cell: (row) => <BlockedOperations blocked={row.blocked} />,
  },
  {
    id: 'analytics',
    header: 'Analytics',
    cell: (row) => <AnalyticsLink capability={row.capability} />,
    align: 'end',
    thClassName: 'pe-3',
    tdClassName: 'pe-3',
  },
];

export function ServicesTable({
  rows,
  pin,
  policyState,
  providers,
  readiness,
  onRetry,
}: {
  rows: ServiceRow[];
  pin: PinState;
  policyState: SourceState;
  providers: ApiResource<Provider[]>;
  readiness: ApiResource<RoutingReadiness[]>;
  onRetry: () => void;
}) {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const visible = useMemo(() => (onlyErrors ? rows.filter(isErrorRow) : rows), [onlyErrors, rows]);

  return (
    <section aria-labelledby="services-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="space-y-0.5">
          <h2 id="services-heading" className="text-lg font-semibold">
            Services
          </h2>
          <p className="text-muted-foreground text-xs">
            Routing readiness and allowance by capability.
          </p>
        </div>
        <p className="text-muted-foreground text-xs">
          Routing policy:{' '}
          <span className="text-foreground font-medium">
            {policyState === 'loading'
              ? 'Checking policy…'
              : policyState === 'error'
                ? 'Policy unavailable'
                : pin.provider
                  ? `Pinned to ${providerLabel(pin.provider)}`
                  : 'Automatic · highest headroom'}
          </span>
        </p>
      </div>

      <StaleNote resource={providers} onRetry={onRetry} />
      <StaleNote resource={readiness} onRetry={onRetry} />
      <LoadError resource={providers} onRetry={onRetry} title="Could not load providers" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Checkbox
            id="only-errors"
            checked={onlyErrors}
            onCheckedChange={(checked) => setOnlyErrors(checked === true)}
          />
          <Label htmlFor="only-errors" className="text-sm font-normal">
            Only errors
          </Label>
        </div>
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {visible.length} of {rows.length} services
        </p>
      </div>

      <DataTable
        ariaLabelledBy="services-heading"
        columns={columns}
        rows={visible}
        getRowKey={(row) => row.capability}
        renderCard={(row) => <ServiceCard row={row} />}
        empty="No service matches this filter."
      />
    </section>
  );
}

function ServiceLink({ capability }: { capability: ServiceRow['capability'] }) {
  return (
    <Link
      href={scopedHref('/services', { capability })}
      className="inline-flex items-center gap-1 text-sm font-medium hover:underline"
    >
      {capabilityLabel(capability)}
      <ArrowUpRight className="text-muted-foreground size-3" aria-hidden />
    </Link>
  );
}

function ServiceStatus({ row }: { row: ServiceRow }) {
  const info = serviceStatusInfo[row.status];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusPill tone={info.tone}>{info.label}</StatusPill>
      {row.partial && <span className="text-muted-foreground text-[11px]">partial</span>}
    </div>
  );
}

/** The narrow layout: one compact card per service, same facts as the table. */
function ServiceCard({ row }: { row: ServiceRow }) {
  return (
    <div className="space-y-2.5 rounded-lg border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <ServiceLink capability={row.capability} />
        <ServiceStatus row={row} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <ProviderIcons providers={row.providers} />
        <HeadroomCell summary={row.headroom} align="end" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BlockedOperations blocked={row.blocked} />
        <AnalyticsLink capability={row.capability} />
      </div>
    </div>
  );
}
