import type { AccessKeyIssued } from '@ostia/contracts';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { CopyValue } from '@/components/copy-value';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CONTROL_API_URL } from '@/lib/control-api';
import { manageKeysHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';

export function gatewayEndpoint(path: string) {
  const base = process.env.NEXT_PUBLIC_CONTROL_GATEWAY_URL ?? CONTROL_API_URL;
  return new URL(`${base.replace(/\/$/, '')}${path}`, window.location.origin).href;
}

export function IssuedKey({ result, close }: { result: AccessKeyIssued; close?: () => void }) {
  const { credentials } = result;
  const fields =
    credentials.type === 'gateway'
      ? [
          ['Endpoint', gatewayEndpoint(credentials.path)],
          ['Bearer token', credentials.token],
        ]
      : [
          ['Account ID', credentials.accountId],
          ['Bucket name', credentials.bucket],
          ['S3 endpoint', credentials.endpoint],
          ['Region', credentials.region],
          ['Access Key ID', credentials.accessKeyId],
          ['Secret Access Key', credentials.secretAccessKey],
        ];
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Copy the credentials before closing this result.
      </p>
      {result.rotation && !result.rotation.previousKeyRevoked && (
        <p role="alert" className="text-destructive text-sm">
          The new key is active. Control could not confirm revocation of the previous key. Retry
          revocation from the key list.
        </p>
      )}
      <dl>
        {fields.map(([label, value]) => (
          <div key={label} className="border-t py-2">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="flex items-center gap-2">
              <code className="min-w-0 break-all text-sm">{value}</code>
              <CopyValue label={label} value={value} />
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        {close ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <Button asChild>
            <Link href={manageKeysHref}>Done</Link>
          </Button>
        )}
        {result.key.flowId && (
          <Button asChild variant="outline">
            <Link href={scopedHref(manageKeysHref, { flow: result.key.flowId, run: result.runId })}>
              {result.runId ? 'View issuance Run' : 'View Flow and Runs'}
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

/** The post-issuance panel: the key material plus its next actions. */
export function IssuedKeyCard({ result }: { result: AccessKeyIssued }) {
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-5 text-primary" /> Access key issued
        </CardTitle>
      </CardHeader>
      <CardContent>
        <IssuedKey result={result} />
      </CardContent>
    </Card>
  );
}
