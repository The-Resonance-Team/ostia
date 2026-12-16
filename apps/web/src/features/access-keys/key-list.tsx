'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, KeyRound, Search } from 'lucide-react';
import type { AccessKeySummary } from '@ostia/contracts';
import { EmptyState } from '@/components/api-state';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn } from '@/components/data-table/types';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { KeyDate, keyScope, keyService, keyStatus, StatusBadge } from './key-display';
import { ManageKey } from './manage-key-dialog';

export function KeyList({
  keys,
  onChanged,
  createHref,
  currentFlowId,
}: {
  keys: AccessKeySummary[];
  onChanged: () => void;
  createHref?: string;
  currentFlowId?: string;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [now, setNow] = useState(Date.now);
  const [selected, select] = useState<AccessKeySummary>();
  const currentKey = selected && (keys.find(({ id }) => id === selected.id) ?? selected);
  const filter = query.trim().toLowerCase();
  const statuses = [...new Set(keys.map((key) => keyStatus(key, now)))].toSorted();
  const visible = useMemo(
    () =>
      keys.filter(
        (key) =>
          (status === 'all' || keyStatus(key, now) === status) &&
          [
            key.label,
            key.id,
            key.catalogId,
            key.service?.provider,
            key.connection?.type === 'r2' ? key.connection.accessKeyId : undefined,
            keyService(key),
            keyScope(key),
          ].some((value) => value?.toLowerCase().includes(filter)),
      ),
    [keys, status, now, filter],
  );

  const columns = useMemo<DataTableColumn<AccessKeySummary>[]>(
    () => keyColumns({ now, onSelect: select }),
    [now, select],
  );

  if (!keys.length && !selected)
    return (
      <EmptyState
        title="No API keys yet"
        description="Choose a Flow to issue a key for a service. Issued keys and their expiration will appear here."
        action={
          createHref && (
            <Button asChild>
              <Link href={createHref}>
                <KeyRound /> Create a key
              </Link>
            </Button>
          )
        }
      />
    );

  return (
    <section
      aria-label="Issued keys"
      className="overflow-hidden rounded-lg border bg-card text-card-foreground"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 className="self-center text-base font-semibold">
          Issued keys{' '}
          <span className="ml-1 text-sm font-normal text-muted-foreground">{keys.length}</span>
        </h2>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <div className="relative min-w-40 flex-1 self-end sm:w-56">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              className="pl-9"
              aria-label="Search keys"
              type="search"
              placeholder="Search keys"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <ScopeSelect
            id="access-key-filter"
            label="Status"
            hideLabel
            value={status}
            options={[
              { value: 'all', label: 'All statuses' },
              ...[...new Set([...statuses, ...(status === 'all' ? [] : [status])])].map(
                (value) => ({ value, label: value }),
              ),
            ]}
            onChange={setStatus}
          />
        </div>
      </div>
      {visible.length ? (
        <DataTable
          columns={columns}
          rows={visible}
          getRowKey={(key) => key.id}
          frame="plain"
          tableClassName="border-t"
          headerRowClassName="bg-muted/40 hover:bg-muted/40"
        />
      ) : (
        <p className="border-t px-5 py-8 text-center text-sm text-muted-foreground">
          No keys match your filters.
        </p>
      )}
      {currentKey && (
        <ManageKey
          key={currentKey.id}
          accessKey={currentKey}
          status={keyStatus(currentKey, now)}
          currentFlowId={currentFlowId}
          close={() => select(undefined)}
          onChanged={() => {
            setNow(Date.now());
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function keyColumns({
  now,
  onSelect,
}: {
  now: number;
  onSelect: (key: AccessKeySummary) => void;
}): DataTableColumn<AccessKeySummary>[] {
  return [
    {
      id: 'key',
      header: 'Key',
      thClassName: 'pl-4 sm:pl-5',
      tdClassName: 'pl-4 whitespace-normal sm:pl-5',
      cell: (key) => (
        <>
          <button
            type="button"
            className="break-words text-left font-medium hover:underline"
            onClick={() => onSelect(key)}
          >
            {key.label}
          </button>
          <div className="text-muted-foreground mt-0.5 text-xs">{keyService(key)}</div>
        </>
      ),
    },
    {
      id: 'scope',
      header: 'Scope',
      hideBelow: 'md',
      tdClassName: 'max-w-xs truncate text-muted-foreground',
      cell: (key) => <span title={keyScope(key)}>{keyScope(key)}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (key) => <StatusBadge status={keyStatus(key, now)} />,
    },
    {
      id: 'expires',
      header: 'Expires',
      hideBelow: 'sm',
      tdClassName: 'text-muted-foreground',
      cell: (key) => <KeyDate value={key.expiresAt} />,
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      tdClassName: 'pr-4 sm:pr-5',
      cell: (key) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Manage ${key.label}`}
          onClick={() => onSelect(key)}
        >
          <ArrowUpRight />
        </Button>
      ),
    },
  ];
}
