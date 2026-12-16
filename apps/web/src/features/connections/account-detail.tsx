'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AccountSummary } from '@ostia/contracts';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { credentialsScopeHref, providerDetailHref } from '@/lib/control-links';
import { serviceProduct } from '@/lib/service-catalog';
import { AccountSection } from './account-section';
import { OracleCloudDefaults } from './providers/oracle-cloud-defaults';
import {
  accountHref,
  connectionStatus,
  connectionStatuses,
  sameAccount,
  type ConnectionDirectory,
} from './model';

export function AccountDetail({
  account,
  directory,
  reload,
}: {
  account: AccountSummary;
  directory: ConnectionDirectory;
  reload: () => void;
}) {
  const router = useRouter();
  const address = { provider: account.provider, account: account.account };
  const services = directory.connections.filter((entry) => sameAccount(entry, account));
  const displayName =
    account.provider === 'cloudflare'
      ? directory.cloudflare?.accounts?.find((entry) => entry.account === account.account)?.name
      : undefined;
  return (
    <div className="space-y-4">
      <AccountSection
        account={account}
        displayName={displayName}
        onRename={(name) => {
          reload();
          if (name !== account.account)
            router.replace(accountHref({ provider: account.provider, account: name }));
        }}
        onDeleted={() => {
          reload();
          router.replace(providerDetailHref(account.provider));
        }}
      />
      {account.provider === 'oracle-cloud' && (
        <OracleCloudDefaults account={account.account} onChanged={reload} />
      )}
      <Card>
        <CardHeader>
          <CardTitle>Service connections</CardTitle>
        </CardHeader>
        <CardContent>
          {services.length ? (
            <ul className="divide-y rounded-md border">
              {services.map((service) => {
                const state = connectionStatus(service);
                const status = connectionStatuses[state];
                return (
                  <li
                    key={service.capability}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm"
                  >
                    <span>{serviceProduct(service.provider, service.capability).name}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={status.tone}>{status.label}</StatusPill>
                      <Button asChild size="sm" variant="outline">
                        <Link href={credentialsScopeHref(service, accountHref(address))}>
                          {state === 'incomplete' ? 'Connect' : 'Credentials'}
                        </Link>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              No services registered for this account.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
