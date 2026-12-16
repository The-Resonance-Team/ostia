'use client';

import { useState } from 'react';
import { RotateCcw, RotateCw, Search, SlidersHorizontal } from 'lucide-react';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { capabilityLabel } from '@/lib/operations-display';
import { cn } from '@/lib/utils';
import {
  categoryOptions,
  capabilityOptions,
  hasFilters,
  operationOptions,
  statusOptions,
  type ServiceFilters,
} from './filters';
import { categoryLabels, type ServiceRow } from './model';

export function ServiceToolbar({
  filters,
  search,
  onSearch,
  onSearchSubmit,
  rows,
  shown,
  onChange,
  onReset,
  onRefresh,
  busy,
}: {
  filters: ServiceFilters;
  search: string;
  onSearch: (value: string) => void;
  onSearchSubmit: () => void;
  rows: readonly ServiceRow[];
  shown: number;
  onChange: (values: Partial<Record<keyof ServiceFilters, string | null>>) => void;
  onReset: () => void;
  onRefresh: () => void;
  busy: boolean;
}) {
  const active = [filters.category, filters.capability, filters.operation, filters.status].filter(
    (value) => value !== 'all',
  ).length;
  const [showFilters, setShowFilters] = useState(active > 0);
  return (
    <section
      aria-label="Service filters"
      className="bg-card flex flex-wrap items-end gap-2.5 rounded-xl border p-3"
    >
      <div className="relative order-1 min-w-32 grow basis-44">
        <Search
          className="text-muted-foreground pointer-events-none absolute start-3 bottom-2.5 size-4"
          aria-hidden
        />
        <Input
          id="service-search"
          type="search"
          aria-label="Search services, products, or accounts"
          placeholder="Search services"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSearchSubmit();
          }}
          className="ps-9"
        />
      </div>
      <Button
        type="button"
        variant="outline"
        className="order-2 lg:hidden"
        aria-expanded={showFilters}
        aria-controls="service-filter-controls"
        onClick={() => setShowFilters(!showFilters)}
      >
        <SlidersHorizontal aria-hidden /> Filters{active > 0 ? ` (${active})` : ''}
      </Button>
      <div
        id="service-filter-controls"
        className={cn(
          'order-4 w-full grid-cols-2 gap-2.5 lg:order-2 lg:grid lg:w-auto lg:grid-cols-4',
          showFilters ? 'grid' : 'hidden',
        )}
      >
        <div className="min-w-0 lg:w-32 xl:w-36">
          <ScopeSelect
            id="service-category"
            label="Category"
            hideLabel
            value={filters.category}
            options={[
              { value: 'all', label: 'All categories' },
              ...categoryOptions(rows).map((value) => ({ value, label: categoryLabels[value] })),
            ]}
            onChange={(value) => onChange({ category: value })}
          />
        </div>
        <div className="min-w-0 lg:w-32 xl:w-36">
          <ScopeSelect
            id="service-capability"
            label="Capability"
            hideLabel
            value={filters.capability}
            options={[
              { value: 'all', label: 'All capabilities' },
              ...capabilityOptions(rows).map((value) => ({
                value,
                label: capabilityLabel(value),
              })),
            ]}
            onChange={(value) => onChange({ capability: value })}
          />
        </div>
        <div className="min-w-0 lg:w-32 xl:w-36">
          <ScopeSelect
            id="service-operation"
            label="Operations"
            hideLabel
            value={filters.operation}
            options={[{ value: 'all', label: 'All operations' }, ...operationOptions]}
            onChange={(value) => onChange({ operation: value })}
          />
        </div>
        <div className="min-w-0 lg:w-36 xl:w-40">
          <ScopeSelect
            id="service-status"
            label="Status"
            hideLabel
            value={filters.status}
            options={[{ value: 'all', label: 'All statuses' }, ...statusOptions]}
            onChange={(value) => onChange({ status: value })}
          />
        </div>
      </div>
      <div className="order-3 ms-auto flex items-center gap-1 max-[420px]:gap-0">
        <p className="text-muted-foreground me-1 text-sm tabular-nums" aria-live="polite">
          {shown} of {rows.length}
        </p>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Refresh services"
          onClick={onRefresh}
          disabled={busy}
        >
          <RotateCw aria-hidden className={busy ? 'animate-spin' : undefined} />
        </Button>
        {hasFilters(filters) && (
          <Button variant="ghost" size="sm" aria-label="Reset" onClick={onReset}>
            <RotateCcw aria-hidden /> <span className="hidden sm:inline">Reset</span>
          </Button>
        )}
      </div>
    </section>
  );
}
