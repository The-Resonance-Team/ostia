'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchOracleCloudConnection } from '@/lib/control-api';
import { OracleCloudConnect } from '@/features/connections/providers/oracle-cloud-connect';
import { OracleCloudDefaults } from '@/features/connections/providers/oracle-cloud-defaults';
import { OracleCloudPublish } from '@/features/connections/providers/oracle-cloud-publish';
import { OracleScopeSummary } from '@/features/connections/providers/oracle-cloud-service-fields';
import { principalLabel, scopeLabel, serviceRows } from './model';

// The Hub Oracle Cloud components, owned by the provider and unchanged.
export { OracleCloudConnect, OracleCloudDefaults, OracleCloudPublish, OracleScopeSummary };
export { OracleTopicPicker } from '@/features/connections/providers/oracle-cloud-service-fields';
export { failureSummary, failureTone, principalLabel, scopeLabel, serviceRows } from './model';

/**
 * The Oracle Cloud workspace layout.
 *
 * The Hub components keep their visuals and behavior; only their arrangement
 * changes: the connect and defaults forms on the left, the effective scope of
 * every Service connection on the right.
 */
export function OracleCloudWorkspaceLayout({ account }: { account?: string }) {
  const router = useRouter();
  const reload = useCallback(() => router.refresh(), [router]);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <OracleCloudConnect reload={reload} />
        {account !== undefined && account !== '' && (
          <OracleCloudDefaults account={account} onChanged={reload} />
        )}
      </div>
      <div className="min-w-0 space-y-4">
        {account !== undefined && account !== '' && <OracleCloudScopePanel account={account} />}
      </div>
    </div>
  );
}

/**
 * The signing principal and resource scope of each Service connection.
 *
 * The root is named as such and an override is marked, so two principals on
 * one Account are visible without reading a private key.
 */
export function OracleCloudScopePanel({ account }: { account: string }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchOracleCloudConnection(signal).then((report) =>
        report.accounts.find((entry) => entry.account === account),
      ),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Service scopes</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {resource.status === 'loading' && <ApiLoadingState rows={3} label="Loading OCI scopes" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' &&
          (resource.data === undefined ? (
            <p className="text-muted-foreground text-sm">No connection stored for this Account.</p>
          ) : (
            <>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Signing principal</dt>
                  <dd className="break-all">{principalLabel(resource.data.signing)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Resource scope</dt>
                  <dd className="break-all">{scopeLabel(resource.data.scope)}</dd>
                </div>
              </dl>
              <ul className="divide-y rounded-md border text-sm">
                {serviceRows(resource.data).map((row) => (
                  <li key={row.capability} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="w-28 shrink-0 font-medium">{row.capability}</span>
                    <span className="text-muted-foreground break-all">{row.principal}</span>
                    <span className="ms-auto break-all">{row.scope}</span>
                    {row.overridden && <Badge variant="secondary">Override</Badge>}
                  </li>
                ))}
              </ul>
            </>
          ))}
      </CardContent>
    </Card>
  );
}
