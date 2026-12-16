import Link from 'next/link';
import type { AccountName } from '@ostia/contracts';
import { StatusPill } from '@/components/status-pill';
import { connectionReason, connectionStatus, connectionStatuses } from '@/lib/connection-status';
import { credentialsScopeHref } from '@/lib/control-links';
import { serviceProduct } from '@/lib/service-catalog';
import { accountHref, type Connection } from '@/features/connections/model';

/** Per-account service access for the accounts a Cloudflare connection discovered. */
export function CloudflareServiceChecks({
  accounts,
  connections,
}: {
  accounts: readonly AccountName[];
  connections: readonly Connection[];
}) {
  return (
    <section aria-label="Discovered accounts and service access" className="space-y-3">
      <h2 className="text-base font-semibold">Discovered accounts and service access</h2>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        {accounts.map((account) => (
          <details key={account} className="rounded-lg border bg-card px-4 py-3">
            <summary className="cursor-pointer break-words text-sm font-medium">{account}</summary>
            <ul className="mt-2 divide-y">
              {connections
                .filter((entry) => entry.account === account)
                .map((connection) => {
                  const state = connectionStatus(connection);
                  const status = connectionStatuses[state];
                  return (
                    <li key={connection.capability} className="space-y-1 py-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <Link className="hover:underline" href={credentialsScopeHref(connection)}>
                          {serviceProduct('cloudflare', connection.capability).name}
                        </Link>
                        <StatusPill tone={status.tone}>{status.label}</StatusPill>
                      </div>
                      {state !== 'verified' && (
                        <p className="text-muted-foreground">{connectionReason(connection)}</p>
                      )}
                    </li>
                  );
                })}
            </ul>
            <Link
              href={accountHref({ provider: 'cloudflare', account })}
              className="text-xs underline"
            >
              Manage account
            </Link>
          </details>
        ))}
      </div>
    </section>
  );
}
