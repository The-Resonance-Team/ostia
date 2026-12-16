import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import type { AdapterSurface, InventoryMetadata, InventoryResource } from '@ostia/contracts';
import { CopyValue } from '@/components/copy-value';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { newKeyHref } from '@/lib/access-key-links';
import { scopedHref, credentialsScopeHref, providerDetailHref } from '@/lib/control-links';
import { providerLabel, resourceLabel, shortIdentifier } from '@/lib/operations-display';
import { R2BucketSections } from './r2-bucket-sections';
import { serviceProduct } from '@/lib/service-catalog';

export function InventoryDetail({
  resource,
  scope,
}: {
  resource: InventoryResource;
  scope: AdapterSurface;
}) {
  const { provider, account, capability } = scope;
  const address = { provider, account, capability };
  const product = serviceProduct(provider, capability);
  const jurisdiction = String(resource.metadata?.Jurisdiction ?? 'default');
  const directKey = provider === 'cloudflare' && resource.kind === 'r2-bucket';
  return (
    <>
      <SheetHeader className="border-b pe-12">
        <SheetTitle className="break-words">{resourceLabel(resource)}</SheetTitle>
        <SheetDescription>
          <Link
            href={providerDetailHref(provider, { tab: 'accounts' })}
            className="hover:underline"
          >
            {providerLabel(provider)}
          </Link>
          {' · '}
          <Link href={credentialsScopeHref(address)} className="hover:underline">
            {account}
          </Link>
          {' · '}
          <Link
            href={providerDetailHref(provider, {
              tab: 'services',
              capability,
            })}
            className="hover:underline"
          >
            {product.name}
          </Link>
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-5 px-4 pb-5">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <a
              href={officialLink(resource.consoleUrl) ?? product.url}
              target="_blank"
              rel="noreferrer"
            >
              {officialLink(resource.consoleUrl) ? 'Open in provider' : 'Open service'}{' '}
              <ArrowUpRight />
            </a>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href={scopedHref('/analytics/quotas', address)}>
              View quota <ArrowRight />
            </Link>
          </Button>
          {directKey && (
            <Button asChild size="sm">
              <Link
                href={scopedHref(newKeyHref, {
                  type: 'r2',
                  account,
                  bucket: resource.name ?? resource.id,
                  jurisdiction,
                })}
              >
                Create access key <ArrowRight />
              </Link>
            </Button>
          )}
        </div>
        <dl className="grid gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs">Resource type</dt>
            <dd>{resource.kind.replaceAll('-', ' ')}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Resource ID</dt>
            <dd className="flex items-center gap-1">
              <code>{shortIdentifier(resource.id)}</code>
              <CopyValue label="resource ID" value={resource.id} />
            </dd>
          </div>
          {Object.entries(resource.metadata ?? {}).map(([name, value]) => (
            <MetadataRow key={name} name={name} value={value} />
          ))}
        </dl>
        {directKey && (
          <R2BucketSections account={account} bucket={resource.id} jurisdiction={jurisdiction} />
        )}
      </div>
    </>
  );
}

function officialLink(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

function MetadataRow({ name, value }: { name: string; value: InventoryMetadata }) {
  const identifier = /[\s-](id|ocid|uuid)$/i.test(name);
  const display =
    typeof value === 'boolean'
      ? value
        ? 'Yes'
        : 'No'
      : typeof value === 'number' && ['Created', 'Updated'].includes(name) && value > 1_000_000_000
        ? new Date(value < 10_000_000_000 ? value * 1000 : value).toLocaleString()
        : Array.isArray(value)
          ? value.join(', ')
          : String(value);
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{name}</dt>
      <dd className="break-words">
        {identifier ? (
          <>
            <code>{shortIdentifier(display)}</code>
            <CopyValue label={name} value={display} />
          </>
        ) : (
          display
        )}
      </dd>
    </div>
  );
}
