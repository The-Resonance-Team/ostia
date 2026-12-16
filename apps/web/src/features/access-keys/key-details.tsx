import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AccessKeySummary } from '@ostia/contracts';
import { CopyValue } from '@/components/copy-value';
import { manageKeysHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { gatewayEndpoint } from './issued-key';
import { KeyDate, keyPermissionLabels, StatusBadge } from './key-display';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function Identifier({ label, value }: { label: string; value: string }) {
  return (
    <Detail label={label}>
      <span className="flex min-w-0 items-start gap-1.5">
        <code className="min-w-0 break-all">{value}</code>
        <CopyValue label={label} value={value} />
      </span>
    </Detail>
  );
}

export function KeyDetails({
  accessKey: key,
  status,
  close,
  currentFlowId,
}: {
  accessKey: AccessKeySummary;
  status: string;
  close: () => void;
  /** The Flow page already open, so its link would point at itself. */
  currentFlowId?: string;
}) {
  const { connection, service } = key;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-sm">
      <Detail label="Status">
        <StatusBadge status={status} />
      </Detail>
      <Identifier label="Key ID" value={key.id} />
      {service && (
        <Detail label="Service">
          {providerLabel(service.provider)} / {service.name} ({service.capability})
        </Detail>
      )}
      {key.type === 'r2' ? (
        <>
          <Detail label="Account">{key.account}</Detail>
          <Detail label="Bucket">{key.bucket}</Detail>
          <Detail label="Jurisdiction">{key.jurisdiction}</Detail>
          <Detail label="Permissions">{keyPermissionLabels[key.permission]}</Detail>
        </>
      ) : (
        <>
          <Detail label="Operation">{key.operation}</Detail>
          <Detail label="Accounts">
            {key.allAccounts
              ? 'Full accounts'
              : key.accounts
                  .map(({ provider, account }) => `${providerLabel(provider)} / ${account}`)
                  .join(', ')}
          </Detail>
        </>
      )}
      {connection?.type === 'r2' && (
        <>
          <Identifier label="Account ID" value={connection.accountId} />
          <Identifier label="S3 endpoint" value={connection.endpoint} />
          <Identifier label="Access Key ID" value={connection.accessKeyId} />
          <Detail label="Region">{connection.region}</Detail>
        </>
      )}
      {connection?.type === 'gateway' && (
        <Identifier label="Endpoint" value={gatewayEndpoint(connection.path)} />
      )}
      <Detail label="Created">
        <KeyDate value={key.createdAt} full />
      </Detail>
      <Detail label="Expires">
        <KeyDate value={key.expiresAt} full />
      </Detail>
      {key.revokedAt && (
        <Detail label="Revoked">
          <KeyDate value={key.revokedAt} full />
        </Detail>
      )}
      {key.catalogId && <Detail label="Catalog Flow">{key.catalogId}</Detail>}
      {key.policy && (
        <Detail label="Flow policy">
          <span className="capitalize">{key.policy.status}</span>
          {key.policy.reason && <p className="mt-1 text-muted-foreground">{key.policy.reason}</p>}
        </Detail>
      )}
      {key.flowId && key.flowId !== currentFlowId && (
        <Detail label="Flow instance">
          <Link
            className="text-primary underline-offset-4 hover:underline"
            href={scopedHref(manageKeysHref, { flow: key.flowId })}
            onClick={close}
          >
            View Flow and Runs
          </Link>
        </Detail>
      )}
    </dl>
  );
}
