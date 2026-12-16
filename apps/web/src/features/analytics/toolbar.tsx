'use client';

import { RotateCcw } from 'lucide-react';
import type { AnalyticsSummary } from '@ostia/contracts';
import { ScopeSelect } from '@/components/scope-select';
import type { Capability, Provider } from '@/lib/control-api';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScopeSummary } from './summary';
import {
  ANALYTICS_RANGES,
  dateInput,
  rangeLabels,
  type AnalyticsRange,
  type RangeSelection,
} from './range';

export type GroupBy = 'service' | 'provider';

export function AnalyticsToolbar({
  group,
  service,
  provider,
  account,
  services,
  providers,
  accounts,
  selection,
  summary,
  rangeLabel,
  onGroup,
  onService,
  onProvider,
  onAccount,
  onRange,
  onCustomRange,
  onReset,
}: {
  group: GroupBy;
  service?: string;
  provider?: string;
  account?: string;
  services: readonly Capability[];
  providers: readonly Provider['name'][];
  accounts: readonly string[];
  selection: RangeSelection;
  summary?: AnalyticsSummary;
  rangeLabel?: string;
  onGroup: (value: GroupBy) => void;
  onService: (value?: string) => void;
  onProvider: (value?: string) => void;
  onAccount: (value?: string) => void;
  onRange: (value: AnalyticsRange) => void;
  onCustomRange: (value: { from: string; to: string }) => void;
  onReset: () => void;
}) {
  return (
    <section
      aria-label="Analytics filters"
      className="flex flex-wrap items-end gap-x-3 gap-y-2 p-3"
    >
      <ScopeSelect
        id="analytics-group"
        label="Group by"
        value={group}
        options={[
          { value: 'service', label: 'Service' },
          { value: 'provider', label: 'Provider' },
        ]}
        onChange={(value) => onGroup(value === 'provider' ? 'provider' : 'service')}
      />
      <ScopeSelect
        id="analytics-service"
        label="Service"
        hideLabel
        value={service ?? 'all'}
        options={[
          { value: 'all', label: 'All services' },
          ...services.map((value) => ({ value, label: capabilityLabel(value) })),
        ]}
        onChange={(value) => onService(value === 'all' ? undefined : value)}
      />
      <ScopeSelect
        id="analytics-provider"
        label="Provider"
        hideLabel
        value={provider ?? 'all'}
        options={[
          { value: 'all', label: 'All providers' },
          ...providers.map((value) => ({ value, label: providerLabel(value) })),
        ]}
        onChange={(value) => onProvider(value === 'all' ? undefined : value)}
      />
      {provider && (
        <ScopeSelect
          id="analytics-account"
          label="Account"
          hideLabel
          value={account ?? 'all'}
          options={[
            { value: 'all', label: 'All accounts' },
            ...accounts.map((value) => ({ value, label: value })),
          ]}
          onChange={(value) => onAccount(value === 'all' ? undefined : value)}
        />
      )}
      <div className="space-y-1.5">
        <Label>Range</Label>
        <div role="group" aria-label="Time range" className="flex flex-wrap gap-1">
          {ANALYTICS_RANGES.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={selection.range === value ? 'default' : 'outline'}
              aria-pressed={selection.range === value}
              onClick={() => onRange(value)}
            >
              {rangeLabels[value]}
            </Button>
          ))}
        </div>
      </div>
      {selection.range === 'custom' && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="analytics-from">From</Label>
            <Input
              id="analytics-from"
              type="date"
              className="w-36"
              value={dateInput(selection.from)}
              max={dateInput(selection.to)}
              onChange={(event) =>
                onCustomRange({ from: event.target.value, to: selection.to ?? '' })
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="analytics-to">To</Label>
            <Input
              id="analytics-to"
              type="date"
              className="w-36"
              value={dateInput(selection.to)}
              min={dateInput(selection.from)}
              onChange={(event) =>
                onCustomRange({ from: selection.from ?? '', to: event.target.value })
              }
            />
          </div>
        </>
      )}
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 sm:ms-auto sm:w-auto">
        {summary && rangeLabel && <ScopeSummary summary={summary} rangeLabel={rangeLabel} />}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ms-auto sm:ms-0"
          onClick={onReset}
        >
          <RotateCcw /> Reset filters
        </Button>
      </div>
    </section>
  );
}
