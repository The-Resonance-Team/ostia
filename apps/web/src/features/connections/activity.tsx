'use client';

import Link from 'next/link';
import type { InventoryQuery } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchChanges } from '@/lib/control-api';
import { credentialsScopeHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';
import { accountLabel, connectionStatuses, type ConnectionDirectory } from './model';
import { connectionTime } from './time';

export function ConnectionActivity({
  directory,
  scope,
}: {
  directory: ConnectionDirectory;
  scope: Partial<InventoryQuery>;
}) {
  const audit = useApiResource(fetchChanges);
  const connections = directory.connections.filter(
    (row) =>
      (!scope.provider || scope.provider === row.provider) &&
      (!scope.account || scope.account === row.account) &&
      (!scope.capability || scope.capability === row.capability),
  );
  const accountName = (provider: string, account: string) => {
    const summary = directory.accounts.find(
      (entry) => entry.provider === provider && entry.account === account,
    );
    return summary ? accountLabel(summary) : account;
  };
  const checks = connections.flatMap((row) =>
    row.history.map((entry) => ({
      id: entry.id,
      title: `${providerLabel(row.provider)} · ${accountName(row.provider, row.account)} · ${serviceProduct(row.provider, row.capability).name}`,
      description: connectionStatuses[entry.state].label,
      href: credentialsScopeHref(row),
      createdAt: entry.checkedAt,
    })),
  );
  const fields = new Set(
    connections.flatMap(({ provider, account, capability, fields: items }) => {
      const address = `${provider} / ${account} / ${capability}`;
      return [address].concat(items.map(({ field }) => `${address} / ${field}`));
    }),
  );
  const updates =
    audit.resource.status === 'ready'
      ? audit.resource.data.flatMap((row) => {
          const { category, subject, before, after } = row;
          const matches =
            category === 'credential'
              ? fields.has(subject) ||
                (!scope.account &&
                  !scope.capability &&
                  (subject.startsWith(`${scope.provider} / `) ||
                    (scope.provider && subject.startsWith(`${providerLabel(scope.provider)} / `))))
              : category === 'account' &&
                (!scope.provider || scope.provider === subject) &&
                (!scope.account ||
                  scope.account === before ||
                  after === `Created ${scope.account}` ||
                  after === `Renamed to ${scope.account}`);
          return matches
            ? [
                {
                  id: String(row.id),
                  title: subject,
                  description: after ?? before ?? 'Updated',
                  createdAt: row.createdAt,
                  href: undefined,
                },
              ]
            : [];
        })
      : [];
  const events = [...checks, ...updates].toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connection activity</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {audit.resource.status === 'loading' && (
          <ApiLoadingState label="Loading account changes" rows={2} />
        )}
        {audit.resource.status === 'error' && (
          <ApiErrorState message={audit.resource.message} onRetry={audit.reload} />
        )}
        {directory.verificationUnavailable && (
          <p role="status" className="text-muted-foreground text-sm">
            Access check history is currently unavailable.
          </p>
        )}
        {events.length ? (
          <ol className="divide-y">
            {events.map((item) => (
              <li
                key={item.id}
                className="grid gap-1 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <span className="min-w-0 break-words font-medium">
                  {item.href ? (
                    <Link href={item.href} className="hover:underline">
                      {item.title}
                    </Link>
                  ) : (
                    item.title
                  )}
                </span>
                <time className="text-muted-foreground" dateTime={item.createdAt}>
                  {connectionTime(item.createdAt)}
                </time>
                <p className="text-muted-foreground">{item.description}</p>
              </li>
            ))}
          </ol>
        ) : (
          audit.resource.status === 'ready' && (
            <EmptyState
              title="No connection activity"
              description="Account changes, saved credentials and access checks appear here."
            />
          )
        )}
      </CardContent>
    </Card>
  );
}
