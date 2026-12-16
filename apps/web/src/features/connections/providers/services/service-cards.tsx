'use client';

import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { StatusPill } from '@/components/status-pill';
import type { DataTableCellContext } from '@/components/data-table/types';
import { Button } from '@/components/ui/button';
import { capabilityLabel } from '@/lib/operations-display';
import { cn } from '@/lib/utils';
import {
  actionFor,
  actionHref,
  actionLabels,
  bestConnection,
  categoryLabels,
  productNames,
  serviceStatusInfo,
  type ServiceRow,
} from './model';
import { ServiceDetail } from './service-detail';

/**
 * The narrow directory: one compact card per service. It shares the table's
 * expanded row state, so a service opened on desktop is still open on mobile.
 */
export function ServiceCard({
  row,
  returnTo,
  context,
}: {
  row: ServiceRow;
  returnTo: string;
  context: DataTableCellContext<ServiceRow>;
}) {
  const detailId = `${context.row.id}-card-detail`;
  const info = serviceStatusInfo(row);
  const action = actionFor(row.status);
  const names = productNames(row);
  const capability = capabilityLabel(row.capability);
  const category = categoryLabels[row.category];
  return (
    <div className="bg-card rounded-xl border">
      <div className="space-y-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">{names.length === 1 ? names[0]! : capability}</p>
            <p className="text-muted-foreground text-xs">
              {category === capability ? category : `${category} · ${capability}`}
            </p>
          </div>
          <StatusPill tone={info.tone}>{info.label}</StatusPill>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">{row.reason}</p>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant={action === 'open' ? 'outline' : 'default'} asChild>
              <Link href={actionHref(action, bestConnection(row).connection, returnTo)}>
                {actionLabels[action]}
              </Link>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-expanded={context.expanded}
              aria-controls={detailId}
              aria-label={`${context.expanded ? 'Hide' : 'Show'} details for ${capability}`}
              onClick={context.toggleExpanded}
            >
              <ChevronDown
                aria-hidden
                className={cn('transition-transform', context.expanded && 'rotate-180')}
              />
            </Button>
          </div>
        </div>
      </div>
      {context.expanded && (
        <div id={detailId} className="border-t p-3">
          <ServiceDetail row={row} returnTo={returnTo} />
        </div>
      )}
    </div>
  );
}
