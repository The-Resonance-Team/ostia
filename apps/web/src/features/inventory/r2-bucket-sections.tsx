import { useCallback } from 'react';
import type { R2BucketDetail } from '@ostia/contracts';
import { CopyValue } from '@/components/copy-value';
import { useApiResource } from '@/hooks/use-api-resource';
import { request } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';

export function R2BucketSections({
  account,
  bucket,
  jurisdiction,
}: {
  account: string;
  bucket: string;
  jurisdiction: string;
}) {
  const load = useCallback(
    (signal: AbortSignal) =>
      request<R2BucketDetail>(
        scopedHref('/inventory/r2-details', { account, bucket, jurisdiction }),
        { signal },
      ),
    [account, bucket, jurisdiction],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading')
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Reading R2 bucket settings…
      </p>
    );
  if (resource.status === 'error')
    return (
      <div className="text-sm" role="status">
        {resource.message}{' '}
        <button className="underline" onClick={reload}>
          Retry
        </button>
      </div>
    );
  return (
    <section aria-label="R2 bucket settings" className="space-y-2">
      <div>
        <p className="text-muted-foreground text-xs">S3 endpoint</p>
        <div className="flex items-center gap-1 text-sm">
          <code className="break-all">{resource.data.endpoint}</code>
          <CopyValue label="S3 endpoint" value={resource.data.endpoint} />
        </div>
      </div>
      {resource.data.sections.map(({ label, status, data }) => (
        <details key={label} className="rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            {label}
            {status === 'unavailable' && ' · unavailable'}
          </summary>
          {status === 'available' ? (
            <pre className="text-muted-foreground mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(data, null, 2)}
            </pre>
          ) : (
            <p className="text-muted-foreground mt-2 text-xs">
              Cloudflare did not return this section with the current credentials.
            </p>
          )}
        </details>
      ))}
    </section>
  );
}
