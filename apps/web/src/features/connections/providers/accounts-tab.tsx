'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { Provider, QuotaReport } from '@/lib/control-api';
import { EmptyState } from '@/components/api-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { hasUnavailableRead } from '@/lib/connection-status';
import { providerConnectForm } from '@/components/provider-screens';
import type { ConnectionDirectory } from '../model';
import { ConnectAccount } from './connect-account';
import { AccountCard } from './account-card';
import { accountNames, providerConnections } from './data';

/** Accounts tab: connect in place, then allowance and links per Account. */
export function ProviderAccounts({
  provider,
  directory,
  quotas,
  capability,
  account,
  initiallyAdding,
  reload,
}: {
  provider: Provider;
  directory: ConnectionDirectory;
  quotas: QuotaReport[];
  capability?: string;
  account?: string;
  initiallyAdding: boolean;
  reload: () => void;
}) {
  const [query, setQuery] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const accounts = accountNames(directory, provider.name);
  const connections = providerConnections(directory, provider.name);
  const failedAccounts = new Set(
    connections.filter(hasUnavailableRead).map((entry) => entry.account),
  );
  const search = query.trim().toLowerCase();
  const visible = accounts.filter((name) => {
    const meta = directory.accounts.find(
      ({ provider: owner, account: label }) => owner === provider.name && label === name,
    );
    return `${name} ${meta?.note ?? ''} ${meta?.email ?? ''}`.toLowerCase().includes(search);
  });
  const available = failedOnly ? [] : visible.filter((name) => !failedAccounts.has(name));
  const unavailable = visible.filter((name) => failedAccounts.has(name));
  const [adding, setAdding] = useState(
    initiallyAdding || accounts.length === 0 || Boolean(capability && !account),
  );
  const ConnectForm = providerConnectForm(provider.name);
  const renderAccount = (entry: string) => (
    <AccountCard
      key={entry}
      provider={provider}
      account={entry}
      directory={directory}
      quotas={quotas.filter((report) => report.account === entry)}
      highlight={entry === account}
      highlightCapability={entry === account ? capability : undefined}
    />
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-[1_1_26rem]">
          {accounts.length > 0 && (
            <>
              <Input
                aria-label="Search provider accounts"
                placeholder="Search accounts"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="w-full sm:min-w-36 sm:max-w-xs sm:flex-1"
              />
              <div className="flex flex-wrap gap-1" aria-label="Account filters">
                <Button
                  size="sm"
                  type="button"
                  variant={failedOnly ? 'ghost' : 'secondary'}
                  aria-pressed={!failedOnly}
                  onClick={() => setFailedOnly(false)}
                >
                  All accounts · {accounts.length}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant={failedOnly ? 'secondary' : 'ghost'}
                  aria-pressed={failedOnly}
                  onClick={() => setFailedOnly(true)}
                >
                  Unavailable · {failedAccounts.size}
                </Button>
              </div>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={adding ? 'outline' : 'default'}
            type="button"
            aria-expanded={adding}
            onClick={() => setAdding((open) => !open)}
          >
            {!adding && <Plus aria-hidden />}
            {adding ? 'Close account form' : 'Connect account'}
          </Button>
        </div>
      </div>
      {adding &&
        (ConnectForm ? (
          <ConnectForm
            directory={directory}
            provider={provider.name}
            initialCapability={capability}
            reload={reload}
          />
        ) : (
          <ConnectAccount
            directory={directory}
            provider={provider.name}
            initialCapability={capability}
            reload={reload}
          />
        ))}
      {accounts.length === 0 ? (
        !adding && (
          <EmptyState
            title="No accounts yet"
            description="Connect an account to review its services."
          />
        )
      ) : (
        <>
          {unavailable.length > 0 && (
            <section aria-labelledby="provider-unavailable" className="space-y-2">
              <h2 id="provider-unavailable" className="text-sm font-semibold">
                Unavailable
              </h2>
              {unavailable.map(renderAccount)}
            </section>
          )}
          {available.length > 0 && (
            <section aria-label="Other accounts" className="space-y-2">
              {unavailable.length > 0 && <h2 className="text-sm font-semibold">Other accounts</h2>}
              {available.map(renderAccount)}
            </section>
          )}
          {!available.length && !unavailable.length && (
            <EmptyState
              title={failedOnly ? 'No unavailable accounts match' : 'No matching accounts'}
              description="Try another search or account filter."
            />
          )}
        </>
      )}
    </div>
  );
}
