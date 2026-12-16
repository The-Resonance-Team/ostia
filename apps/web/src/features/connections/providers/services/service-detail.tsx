'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { FlowDefinition } from '@ostia/contracts';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  connectionReason,
  connectionStatuses,
  hasUnavailableRead,
  statusSummary,
} from '@/lib/connection-status';
import { newKeyHref } from '@/lib/access-key-links';
import { credentialsScopeHref, scopedHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';
import {
  actionFor,
  actionHref,
  actionLabels,
  type ServiceConnection,
  type ServiceRow,
} from './model';

/** The expanded view of one service: every Provider, Account and Flow behind it. */
export function ServiceDetail({ row, returnTo }: { row: ServiceRow; returnTo: string }) {
  const providers = [...new Set(row.connections.map(({ connection }) => connection.provider))];
  const renderConnection = (entry: ServiceConnection) => (
    <ConnectionLine key={entry.connection.account} entry={entry} returnTo={returnTo} />
  );
  return (
    <div className="space-y-4">
      {providers.map((provider) => {
        const connections = row.connections.filter(
          ({ connection }) => connection.provider === provider,
        );
        const available = connections.filter(({ connection }) => !hasUnavailableRead(connection));
        const unavailable = connections.filter(({ connection }) => hasUnavailableRead(connection));
        const product = serviceProduct(provider, row.capability);
        const flows = connections[0]?.flows ?? [];
        return (
          <section
            key={provider}
            aria-label={`${providerLabel(provider)} ${product.name}`}
            className="space-y-1.5"
          >
            <header className="flex flex-wrap items-center gap-2">
              <ProviderLogo provider={provider} compact />
              <h4 className="text-sm font-medium">
                {providerLabel(provider)} · {product.name}
              </h4>
              <span className="text-muted-foreground text-xs">
                {statusSummary(connections.map(({ connection }) => connection))}
              </span>
              {product.ownUrl && (
                <a
                  href={product.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted-foreground ms-auto inline-flex items-center gap-1 text-xs hover:underline"
                >
                  Provider page <ArrowUpRight className="size-3" aria-hidden />
                </a>
              )}
            </header>
            {available.length > 0 && (
              <ul className="divide-y rounded-lg border">{available.map(renderConnection)}</ul>
            )}
            {unavailable.length > 0 && (
              <div className="space-y-1.5">
                <h5 className="text-sm font-medium">Unavailable</h5>
                <ul aria-label="Unavailable accounts" className="divide-y rounded-lg border">
                  {unavailable.map(renderConnection)}
                </ul>
              </div>
            )}
            {flows.length > 0 && (
              <FlowLinks
                flows={flows}
                account={
                  connections.find(({ connection }) => connection.configured)?.connection.account
                }
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

function ConnectionLine({ entry, returnTo }: { entry: ServiceConnection; returnTo: string }) {
  const { connection, status } = entry;
  const info = connectionStatuses[status];
  const action = actionFor(status);
  const scope = connection.fields.find((field) => field.oracleScope)?.oracleScope;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm">
      <span className="font-medium">{connection.account}</span>
      <StatusPill tone={info.tone}>{info.label}</StatusPill>
      <span className="text-muted-foreground min-w-0 text-xs">{connectionReason(connection)}</span>
      {scope && (
        <span className="text-xs text-muted-foreground" title={scope.compartment}>
          {scope.region} ·{' '}
          {scope.compartment === scope.tenancy
            ? 'Tenancy root'
            : `Compartment …${scope.compartment.slice(-8)}`}
        </span>
      )}
      <span className="flex flex-wrap items-center gap-1">
        {connection.act && <Badge variant="outline">Act</Badge>}
        {connection.provisionKinds.length > 0 && (
          <Badge
            variant="outline"
            title={connection.provisionKinds.map(({ kind }) => kind).join(', ')}
          >
            Provision
          </Badge>
        )}
      </span>
      <span className="ms-auto flex flex-wrap gap-2">
        {connection.provider === 'oracle-cloud' && action === 'open' && (
          <Button size="sm" variant="ghost" asChild>
            <Link href={credentialsScopeHref(connection, returnTo)}>
              {connection.capability === 'notifications' ? 'Manage topic' : 'Manage access'}
            </Link>
          </Button>
        )}
        <Button size="sm" variant={action === 'open' ? 'outline' : 'default'} asChild>
          <Link href={actionHref(action, connection, returnTo)}>{actionLabels[action]}</Link>
        </Button>
      </span>
    </li>
  );
}

function FlowLinks({ flows, account }: { flows: readonly FlowDefinition[]; account?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="text-muted-foreground">Access Flows</span>
      {flows.map((flow) =>
        flow.status === 'enabled' ? (
          <Link
            key={flow.id}
            href={scopedHref(newKeyHref, { catalog: flow.id, account })}
            className="underline underline-offset-2 hover:text-foreground"
          >
            {flow.label}
          </Link>
        ) : (
          <span key={flow.id} className="text-muted-foreground" title={flow.reason}>
            {flow.label} · {flow.status}
          </span>
        ),
      )}
    </div>
  );
}
