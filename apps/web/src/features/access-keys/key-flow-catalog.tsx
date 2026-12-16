'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { FlowDefinition } from '@ostia/contracts';
import { DataTable } from '@/components/data-table/data-table';
import type { DataTableColumn } from '@/components/data-table/types';
import { ScopeSelect } from '@/components/scope-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { newKeyHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import type { IssueKeyPrefill } from './issue-key-form';
import { FlowIdentity, flowMode } from './key-display';

const statuses = {
  enabled: 'Enabled',
  disabled: 'Disabled',
  retired: 'Retired',
};

const statusRank = { enabled: 0, disabled: 1, retired: 2 } as const;

/** A flow outside the provider catalog: MCP access and AI inference. */
const isControlFlow = (flow: FlowDefinition) => flow.provider === undefined;

function flowDescription(flow: FlowDefinition) {
  return [
    flow.provider && providerLabel(flow.provider),
    flowMode(flow),
    flow.issuer === 'provider' ? 'Provider-issued' : 'Control-issued',
  ]
    .filter(Boolean)
    .join(' · ');
}

function FlowAction({ flow, prefill }: { flow: FlowDefinition; prefill: IssueKeyPrefill }) {
  if (flow.status !== 'enabled') return null;
  if (flow.credential === 'oauth-grant')
    return (
      <Button asChild variant="outline" size="sm">
        <Link href="/mcp-access">
          Open MCP Access <ArrowRight />
        </Link>
      </Button>
    );
  if (!flow.template) return null;
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={scopedHref(newKeyHref, { catalog: flow.id, ...prefill })}>
        Select Flow <span className="sr-only">{flow.label}</span>
        <ArrowRight />
      </Link>
    </Button>
  );
}

function FlowStatus({ flow }: { flow: FlowDefinition }) {
  return (
    <>
      <Badge variant={flow.status === 'enabled' ? 'default' : 'outline'}>
        {statuses[flow.status]}
      </Badge>
      {flow.reason && <p className="text-muted-foreground mt-1 text-xs">{flow.reason}</p>}
    </>
  );
}

/** The narrow layout: identity, status and action for one Flow. */
function FlowCard({ flow, prefill }: { flow: FlowDefinition; prefill: IssueKeyPrefill }) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <FlowIdentity definition={flow} description={flowDescription(flow)} />
        <Badge variant={flow.status === 'enabled' ? 'default' : 'outline'}>
          {statuses[flow.status]}
        </Badge>
      </div>
      {flow.reason && <p className="text-muted-foreground text-xs">{flow.reason}</p>}
      <FlowAction flow={flow} prefill={prefill} />
    </div>
  );
}

function flowColumns(prefill: IssueKeyPrefill): DataTableColumn<FlowDefinition>[] {
  return [
    {
      id: 'flow',
      header: 'Flow',
      value: (flow) => flow.label,
      sortable: true,
      thClassName: 'pl-4 sm:pl-5',
      tdClassName: 'min-w-44 pl-4 whitespace-normal sm:pl-5',
      cell: (flow) => <FlowIdentity definition={flow} description={flowDescription(flow)} />,
    },
    {
      id: 'status',
      header: 'Status',
      value: (flow) => statusRank[flow.status],
      sortable: true,
      tdClassName: 'min-w-32 whitespace-normal',
      cell: (flow) => <FlowStatus flow={flow} />,
    },
    {
      id: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'end',
      tdClassName: 'pr-4 sm:pr-5',
      cell: (flow) => <FlowAction flow={flow} prefill={prefill} />,
    },
  ];
}

export function KeyFlowCatalog({
  flows,
  prefill,
}: {
  flows: FlowDefinition[];
  prefill: IssueKeyPrefill;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const filter = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      flows.filter(
        (flow) =>
          (status === 'all' || flow.status === status) &&
          [
            flow.id,
            flow.label,
            flow.provider && providerLabel(flow.provider),
            flow.capability,
            flowMode(flow),
          ].some((value) => value?.toLowerCase().includes(filter)),
      ),
    [flows, status, filter],
  );
  const controlFlows = visible.filter(isControlFlow);
  const providerFlows = visible.filter((flow) => !isControlFlow(flow));
  const columns = useMemo(() => flowColumns(prefill), [prefill]);

  return (
    <section
      aria-labelledby="key-flow-catalog"
      className="overflow-hidden rounded-lg border bg-card"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 id="key-flow-catalog" className="self-center text-base font-semibold">
          Flow catalog{' '}
          <span className="ml-1 text-sm font-normal text-muted-foreground">{flows.length}</span>
        </h2>
        <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <Input
            className="min-w-36 flex-1 sm:w-56"
            aria-label="Search Flows"
            placeholder="Search Flows"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ScopeSelect
            id="key-flow-status"
            label="Status"
            hideLabel
            value={status}
            onChange={setStatus}
            options={[
              { value: 'all', label: 'All statuses' },
              ...Object.entries(statuses).map(([value, label]) => ({ value, label })),
            ]}
          />
        </div>
      </div>
      {visible.length ? (
        <div className="border-t">
          {providerFlows.length > 0 && (
            <FlowSection
              id="key-provider-flows"
              title="Provider flows"
              description="Issue a key for one provider service."
              flows={providerFlows}
              columns={columns}
              prefill={prefill}
            />
          )}
          {controlFlows.length > 0 && (
            <FlowSection
              id="key-control-flows"
              title="MCP & AI access"
              description="Control-issued access that is not tied to a provider service."
              flows={controlFlows}
              columns={columns}
              prefill={prefill}
            />
          )}
        </div>
      ) : (
        <p className="border-t px-5 py-8 text-center text-sm text-muted-foreground">
          No Flows match your filters.
        </p>
      )}
    </section>
  );
}

function FlowSection({
  id,
  title,
  description,
  flows,
  columns,
  prefill,
}: {
  id: string;
  title: string;
  description: string;
  flows: FlowDefinition[];
  columns: DataTableColumn<FlowDefinition>[];
  prefill: IssueKeyPrefill;
}) {
  return (
    <div className="border-b last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-4 pt-3 pb-2 sm:px-5">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        <span className="text-muted-foreground text-xs">{flows.length}</span>
        <p className="text-muted-foreground w-full text-xs">{description}</p>
      </div>
      <DataTable
        ariaLabelledBy={id}
        columns={columns}
        rows={flows}
        getRowKey={(flow) => flow.id}
        initialSorting={[{ id: 'status', desc: false }]}
        renderCard={(flow) => <FlowCard flow={flow} prefill={prefill} />}
        frame="plain"
        tableClassName="border-t"
        headerRowClassName="bg-muted/40 hover:bg-muted/40"
        density="compact"
      />
    </div>
  );
}
