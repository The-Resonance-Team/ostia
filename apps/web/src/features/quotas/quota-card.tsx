'use client';

import { ArrowRight } from 'lucide-react';
import { quotaTones } from '@/components/quota-bar';
import { StatusPill } from '@/components/status-pill';
import { capabilityLabel, quotaLabels, scopeReasonInfo } from '@/lib/operations-display';
import { lastMeasured, remaining, rowReason, rowUnknown, usedLimit, type QuotaRow } from './model';
import { HistoryLink, Period, ProviderAccount } from './quota-cells';

/** The narrow layout: one compact card per row, same facts as the table. */
export function QuotaCard({ row }: { row: QuotaRow }) {
  const reason = rowReason(row);
  return (
    <div className="bg-card relative rounded-xl border">
      <HistoryLink row={row}>
        <div className="block space-y-2.5 p-3">
          <div className="flex items-start justify-between gap-2">
            <ProviderAccount row={row} />
            <StatusPill tone={quotaTones[row.state]}>{quotaLabels[row.state]}</StatusPill>
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
            <span className="text-foreground font-medium">{capabilityLabel(row.capability)}</span>
            {reason && reason !== 'ready' && <span>· {scopeReasonInfo[reason].label}</span>}
          </div>
          {rowUnknown(row) ? (
            <p className="text-muted-foreground text-xs">
              No allowance number · open History for the reason and observations.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <div>
                <dt className="text-muted-foreground">Used / Limit</dt>
                <dd className="tabular-nums">{usedLimit(row.report)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Remaining</dt>
                <dd className="tabular-nums">{remaining(row.report)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">Period & reset</dt>
                <dd>
                  <Period row={row} />
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-muted-foreground">Last measured</dt>
                <dd>{lastMeasured(row.report)}</dd>
              </div>
            </dl>
          )}
          <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
            Open history <ArrowRight className="size-3" aria-hidden />
          </span>
        </div>
      </HistoryLink>
    </div>
  );
}
