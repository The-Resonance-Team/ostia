'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { StatusPill } from '@/components/status-pill';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { scopedHref } from '@/lib/control-links';
import { connectionReason } from '@/lib/connection-status';
import { fetchQuotas } from '@/lib/control-api';
import { useApiResource } from '@/hooks/use-api-resource';
import { providerLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';
import { CredentialCheck } from './credential-check';
import { CredentialFields } from './credential-fields';
import { accountHref, connectionStatus, connectionStatuses, type Connection } from './model';
import { detailProfiles } from './providers/detail-profile';
import { OracleCloudPublish } from './providers/oracle-cloud-publish';
import { ServiceInventoryPreview } from './providers/service-inventory-preview';
import { connectionTime } from './time';

export function CredentialEditor({
  connection,
  reload,
}: {
  connection: Connection;
  reload: () => void;
}) {
  const { provider, account, capability, history } = connection;
  const address = { provider, account, capability };
  const product = serviceProduct(provider, capability);
  const state = connectionStatus(connection);
  const status = connectionStatuses[state];
  const { fields } = connection;
  const topicId = fields.find((field) => field.oracleScope?.topicId)?.oracleScope?.topicId;
  const [credentialRevision, bumpCredentialRevision] = useState(0);
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>{product.name}</CardTitle>
            <StatusPill tone={status.tone}>{status.label}</StatusPill>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <Link className="hover:underline" href={accountHref(address)}>
              {providerLabel(provider)} · {account}
            </Link>
            {product.ownUrl && (
              <a
                className="inline-flex items-center gap-1 hover:underline"
                href={product.url}
                target="_blank"
                rel="noreferrer"
              >
                Provider page <ExternalLink className="size-3" aria-hidden />
              </a>
            )}
            <Link className="hover:underline" href={scopedHref('/analytics/quotas', address)}>
              Quotas
            </Link>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {state !== 'verified' && (
            <p className="text-muted-foreground text-sm">{connectionReason(connection)}</p>
          )}
          {fields.length ? (
            <>
              <p className="text-muted-foreground text-sm">
                {detailProfiles[provider].credentialHint}
              </p>
              <CredentialFields
                fields={fields}
                onChanged={() => {
                  bumpCredentialRevision((revision) => revision + 1);
                  reload();
                }}
              />
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              This service has no declared credential fields.
            </p>
          )}
          {connection.configured && connection.checkSupported && (
            <CredentialCheck
              key={`check-${credentialRevision}`}
              scope={address}
              onChecked={reload}
            />
          )}
          {connection.configured && (
            <RoutingQuota key={`routing-quota-${credentialRevision}`} scope={address} />
          )}
        </CardContent>
      </Card>
      <div className="min-w-0 space-y-5">
        {state === 'verified' && (
          <ServiceInventoryPreview key={`inventory-preview-${credentialRevision}`} {...address} />
        )}
        {provider === 'oracle-cloud' &&
          capability === 'notifications' &&
          state === 'verified' &&
          topicId && <OracleCloudPublish key={topicId} account={account} topicId={topicId} />}
        <Card>
          <CardHeader>
            <CardTitle>Access check history</CardTitle>
          </CardHeader>
          <CardContent>
            {!connection.historyAvailable ? (
              <p role="status" className="text-muted-foreground text-sm">
                Access check history is currently unavailable.
              </p>
            ) : history.length ? (
              <ol className="divide-y">
                {history.map((result) => {
                  const outcome = connectionStatuses[result.state];
                  return (
                    <li
                      key={result.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                    >
                      <time dateTime={result.checkedAt}>{connectionTime(result.checkedAt)}</time>
                      <StatusPill tone={outcome.tone}>{outcome.label}</StatusPill>
                      {!result.current && (
                        <span className="text-muted-foreground">Previous credentials</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="text-muted-foreground text-sm">No access checks recorded.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function RoutingQuota({
  scope: { provider, account, capability },
}: {
  scope: Pick<Connection, 'provider' | 'account' | 'capability'>;
}) {
  const load = useCallback(
    async (signal: AbortSignal) =>
      (await fetchQuotas(capability, signal)).find(
        (item) => item.provider === provider && item.account === account,
      ),
    [provider, account, capability],
  );
  const { resource } = useApiResource(load);
  const report = resource.status === 'ready' ? resource.data : undefined;
  const message =
    resource.status === 'loading'
      ? 'Checking quota…'
      : resource.status === 'error'
        ? 'Quota status unavailable. See Quotas to try again.'
        : !report?.measurement || report.headroomPercent === null
          ? 'No provider quota measurement.'
          : report.headroomPercent > 0
            ? 'Verified provider quota is available.'
            : 'Verified provider quota is exhausted.';
  return (
    <p role="status" className="text-muted-foreground text-xs">
      Routing quota · {message}
    </p>
  );
}
