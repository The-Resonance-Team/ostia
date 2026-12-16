'use client';

import Link from 'next/link';
import type { Capability } from '@ostia/contracts';
import { EmptyState } from '@/components/api-state';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import {
  connectionGroupStatus,
  connectionStatus,
  connectionStatuses,
  statusSummary,
} from '@/lib/connection-status';
import { serviceProduct } from '@/lib/service-catalog';
import type { Connection, ConnectionDirectory } from '@/features/connections/model';
import {
  cloudflareAccountDetails,
  cloudflareConnectionState,
  cloudflarePrimaryCoverage,
  cloudflareReadCoverage,
} from './coverage';
import { CloudflareServiceChecks } from './service-checks';

/**
 * The Services tab in the Cloudflare sense: one row per Cloudflare service
 * with its account coverage, then the per-account read checks. A rejected read
 * and an unclear one stay distinguishable.
 */
export function CloudflareServices({
  directory,
  onConnectToken,
  onOpenService,
}: {
  directory: ConnectionDirectory;
  onConnectToken: () => void;
  onOpenService: (connection: Connection) => void;
}) {
  const connections = directory.connections.filter(({ provider }) => provider === 'cloudflare');
  const accounts = [
    ...new Set([
      ...(directory.cloudflare?.accounts ?? []).map(({ account }) => account),
      ...connections.map(({ account }) => account),
    ]),
  ];
  const coverage = cloudflareReadCoverage(connections);
  const primary = cloudflarePrimaryCoverage(directory.cloudflare, connections);
  const state = cloudflareConnectionState(directory.cloudflare);
  const details = cloudflareAccountDetails(directory.cloudflare);
  const services = [...new Set(connections.map(({ capability }) => capability))].toSorted();

  if (connections.length === 0)
    return (
      <EmptyState
        title="No Cloudflare services yet"
        description="Connect a Cloudflare token or account to review its services."
        action={
          <Button variant="outline" onClick={onConnectToken}>
            Manage tokens
          </Button>
        }
      />
    );

  return (
    <div className="space-y-5">
      <section
        aria-label="Cloudflare access coverage"
        className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Access coverage</h2>
            <StatusPill tone={state.tone}>{state.label}</StatusPill>
            {coverage.badge && (
              <StatusPill tone={coverage.badge.tone}>{coverage.badge.label}</StatusPill>
            )}
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {coverage.verified}/{coverage.total} service checks verified
            {primary ? ` · ${primary.summary}` : ''}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">{statusSummary(connections)}</p>
        </div>
      </section>

      <section aria-label="Cloudflare services" className="space-y-2">
        <h2 className="text-sm font-semibold">Services</h2>
        <ul className="divide-y rounded-lg border bg-card">
          {services.map((capability) => {
            const rows = connections.filter((entry) => entry.capability === capability);
            const status = connectionGroupStatus(rows);
            const product = serviceProduct('cloudflare', capability as Capability);
            const verified = rows.filter((row) => connectionStatus(row) === 'verified').length;
            return (
              <li key={capability} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{product.name}</p>
                  <p className="text-muted-foreground text-xs">
                    {verified}/{rows.length} accounts verified
                  </p>
                </div>
                {status && <StatusPill tone={status.tone}>{status.label}</StatusPill>}
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  onClick={() => onOpenService(rows[0]!)}
                >
                  Open
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      {accounts.length > 0 && (
        <CloudflareServiceChecks accounts={accounts} connections={connections} />
      )}

      {details.size === 0 && (
        <p className="text-muted-foreground text-xs">
          No Cloudflare Account ID is bound yet. Connect a token on the API tokens tab to bind
          accounts by ID.
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        {connectionStatuses.unverified.label} rows have no recorded check. Use the provider page to
        run one.{' '}
        <Link className="underline" href="/connections/providers/cloudflare?tab=services">
          Open Cloudflare services
        </Link>
      </p>
    </div>
  );
}
