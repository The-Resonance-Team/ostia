'use client';

import { useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import type { QuotaReport } from '@ostia/contracts';
import type { Provider as ProviderEntry } from '@/lib/control-api';
import { EmptyState } from '@/components/api-state';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { hasUnavailableRead } from '@/lib/connection-status';
import type { ConnectionDirectory } from '@/features/connections/model';
import { AccountCard } from '@/features/connections/providers/account-card';
import { ConnectAccount } from '@/features/connections/providers/connect-account';
import { accountNames, providerConnections } from '@/features/connections/providers/data';
import {
  cloudflareAccountDetails,
  cloudflareAccountGroups,
  cloudflareConnectionState,
  cloudflarePrimaryCoverage,
} from './coverage';

/**
 * The Accounts tab in the Cloudflare sense: the token connection summary,
 * search and access filters, then every account grouped as Primary, Linked or
 * Manual. Accounts are Cloudflare Account IDs bound to Control labels; the
 * grouping never matches on a display name.
 */
export function CloudflareAccounts({
  provider,
  directory,
  quotas,
  capability,
  account,
  initiallyAdding,
  reload,
  onConnectToken,
}: {
  provider?: ProviderEntry;
  directory: ConnectionDirectory;
  quotas: QuotaReport[];
  capability?: string;
  account?: string;
  initiallyAdding: boolean;
  reload: () => void;
  onConnectToken: () => void;
}) {
  const [query, setQuery] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const accounts = accountNames(
    directory,
    'cloudflare',
    (directory.cloudflare?.accounts ?? []).map(({ account }) => account),
  );
  const connections = providerConnections(directory, 'cloudflare');
  const status = directory.cloudflare;
  const details = cloudflareAccountDetails(status);
  const state = cloudflareConnectionState(status);
  const coverage = cloudflarePrimaryCoverage(status, connections);
  const failedAccounts = new Set(
    connections.filter(hasUnavailableRead).map((entry) => entry.account),
  );
  const search = query.trim().toLowerCase();
  const visible = accounts.filter((name) => {
    const meta = directory.accounts.find(
      ({ provider, account: label }) => provider === 'cloudflare' && label === name,
    );
    const detail = details.get(name);
    return `${name} ${detail?.name ?? ''} ${detail?.id ?? ''} ${meta?.note ?? ''} ${meta?.email ?? ''}`
      .toLowerCase()
      .includes(search);
  });
  // Hub never opened the account form by itself for Cloudflare.
  const [adding, setAdding] = useState(initiallyAdding || Boolean(capability && !account));
  const providerEntry: ProviderEntry = provider ?? {
    name: 'cloudflare',
    capabilities: [],
    configured: state.state === 'connected',
  };
  const renderAccount = (entry: string) => {
    const detail = details.get(entry);
    return (
      <AccountCard
        key={entry}
        provider={providerEntry}
        account={entry}
        accountLabel={detail?.name}
        accountDetail={
          detail && (
            <>
              {detail.id} · {detail.tokenCount} {detail.tokenCount === 1 ? 'token' : 'tokens'}
            </>
          )
        }
        directory={directory}
        quotas={quotas.filter(
          (report) => report.provider === 'cloudflare' && report.account === entry,
        )}
        highlight={entry === account}
        highlightCapability={entry === account ? capability : undefined}
      />
    );
  };
  return (
    <div className="space-y-4">
      <section
        aria-label="Cloudflare connection"
        className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Cloudflare connection</h2>
            <StatusPill tone={state.tone}>{state.label}</StatusPill>
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {status?.configured
              ? `${status.accountCount} ${status.accountCount === 1 ? 'account' : 'accounts'} across ${status.tokens.length} ${status.tokens.length === 1 ? 'token' : 'tokens'}`
              : 'Connect a User API token to discover accounts.'}
            {coverage ? ` · ${coverage.summary}` : ''}
          </p>
        </div>
        <Button size="sm" variant="outline" type="button" onClick={onConnectToken}>
          <KeyRound aria-hidden /> Manage tokens
        </Button>
      </section>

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
                  {details.size ? 'With access issues' : 'Unavailable'} · {failedAccounts.size}
                </Button>
              </div>
            </>
          )}
        </div>
        <Button
          size="sm"
          variant={adding ? 'outline' : 'default'}
          type="button"
          aria-expanded={adding}
          onClick={() => setAdding((open) => !open)}
        >
          {!adding && <Plus aria-hidden />}
          {adding ? 'Close account form' : 'Add manually'}
        </Button>
      </div>

      {adding && (
        <ConnectAccount
          directory={directory}
          provider="cloudflare"
          initialCapability={capability}
          reload={reload}
        />
      )}

      {accounts.length === 0 ? (
        !adding && (
          <EmptyState
            title="No accounts yet"
            description="Connect a Cloudflare token or an account to review its services."
          />
        )
      ) : details.size > 0 ? (
        <>
          {cloudflareAccountGroups(status, visible).map(({ title, accounts: group }) => {
            const shown = failedOnly ? group.filter((name) => failedAccounts.has(name)) : group;
            return (
              shown.length > 0 && (
                <section key={title} aria-label={title} className="space-y-2">
                  <h2 className="text-sm font-semibold">{title}</h2>
                  {shown.map(renderAccount)}
                </section>
              )
            );
          })}
          {(!visible.length || (failedOnly && failedAccounts.size === 0)) && (
            <EmptyState
              title={failedOnly ? 'No accounts with access issues match' : 'No matching accounts'}
              description="Try another search or account filter."
            />
          )}
        </>
      ) : (
        <>
          {failedOnly
            ? visible.filter((name) => failedAccounts.has(name)).map(renderAccount)
            : visible.map(renderAccount)}
          {visible.length === 0 && (
            <EmptyState
              title="No matching accounts"
              description="Try another search or account filter."
            />
          )}
        </>
      )}
    </div>
  );
}
