import { Injectable } from '@nestjs/common';
import type {
  CloudflareProductId,
  CloudflareResourceDetail,
  CloudflareResourceSection,
  R2Jurisdiction,
} from '@ostia/contracts';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareProductAccess, type CloudflareAccountAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';

type SectionReader = { readonly label: string; readonly read: () => Promise<unknown> };

type DetailOptions = { readonly account?: string; readonly jurisdiction?: R2Jurisdiction };

function segment(value: string): string {
  return encodeURIComponent(value);
}

function consoleUrl(
  product: CloudflareProductId,
  accountId: string,
  id: string,
  jurisdiction = 'default',
): string {
  const path: Record<CloudflareProductId, string> = {
    r2: `r2/${jurisdiction}/buckets/${segment(id)}`,
    d1: `workers/d1/databases/${segment(id)}`,
    kv: `workers/kv/namespaces/${segment(id)}`,
    queues: `workers/queues/${segment(id)}`,
    workers: `workers/services/view/${segment(id)}`,
    'workers-ai': `ai/workers-ai/models/${segment(id)}`,
    vectorize: `vectorize/indexes/${segment(id)}`,
    dns: `zones/${segment(id)}`,
  };
  return `https://dash.cloudflare.com/${accountId}/${path[product]}`;
}

/**
 * One resource's detail as best-effort sections.
 *
 * A section the token cannot read is `unavailable` and never erases the
 * others: the Hub R2 detail already worked this way, and every product keeps
 * that shape so one denied sub-resource does not turn the whole page into an
 * error.
 */
@Injectable()
export class CloudflareProductDetails {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
  ) {}

  async get(
    workspaceId: string,
    actor: AuditActor,
    product: CloudflareProductId,
    id: string,
    options: DetailOptions = {},
  ): Promise<CloudflareResourceDetail> {
    const access = await this.access.resolve(workspaceId, actor, options.account);
    const jurisdiction = options.jurisdiction ?? 'default';
    const readers = this.readers(product, access, id, jurisdiction);
    const settled = await Promise.allSettled(readers.map(async ({ read }) => await read()));
    return {
      product,
      id,
      name: id,
      consoleUrl: consoleUrl(product, access.accountId, id, jurisdiction),
      sections: settled.map((entry, index): CloudflareResourceSection =>
        entry.status === 'fulfilled'
          ? { label: readers[index]!.label, status: 'available', data: entry.value }
          : { label: readers[index]!.label, status: 'unavailable' },
      ),
    };
  }

  private readers(
    product: CloudflareProductId,
    access: CloudflareAccountAccess,
    id: string,
    jurisdiction: R2Jurisdiction,
  ): readonly SectionReader[] {
    const root = `/accounts/${access.accountId}`;
    const r2Init: RequestInit =
      jurisdiction === 'default' ? {} : { headers: { 'cf-r2-jurisdiction': jurisdiction } };
    const read =
      (path: string, operation: string, init: RequestInit = {}) =>
      async (): Promise<unknown> =>
        (await this.http.request<unknown>(access, path, operation, init)).result;
    switch (product) {
      case 'r2': {
        const bucket = `${root}/r2/buckets/${segment(id)}`;
        return [
          { label: 'Bucket properties', read: read(bucket, 'R2 bucket properties', r2Init) },
          {
            label: 'Custom domains',
            read: read(`${bucket}/domains/custom`, 'R2 custom domains', r2Init),
          },
          {
            label: 'Managed public domain',
            read: read(`${bucket}/domains/managed`, 'R2 managed domain', r2Init),
          },
          { label: 'CORS', read: read(`${bucket}/cors`, 'R2 CORS', r2Init) },
          { label: 'Lifecycle', read: read(`${bucket}/lifecycle`, 'R2 lifecycle', r2Init) },
          { label: 'Object locks', read: read(`${bucket}/lock`, 'R2 object locks', r2Init) },
        ];
      }
      case 'd1':
        return [
          { label: 'Database', read: read(`${root}/d1/database/${segment(id)}`, 'D1 database') },
        ];
      case 'kv':
        return [
          {
            label: 'Namespace',
            read: read(`${root}/storage/kv/namespaces/${segment(id)}`, 'KV namespace'),
          },
          {
            label: 'Keys',
            read: read(`${root}/storage/kv/namespaces/${segment(id)}/keys?limit=20`, 'KV keys'),
          },
        ];
      case 'queues':
        return [
          { label: 'Queue', read: read(`${root}/queues/${segment(id)}`, 'Queue') },
          {
            label: 'Consumers',
            read: read(`${root}/queues/${segment(id)}/consumers`, 'Queue consumers'),
          },
        ];
      case 'workers':
        return [
          {
            label: 'Settings',
            read: read(`${root}/workers/scripts/${segment(id)}/settings`, 'Worker settings'),
          },
          { label: 'Subdomain', read: read(`${root}/workers/subdomain`, 'Worker subdomain') },
        ];
      case 'workers-ai':
        return [
          {
            label: 'Model',
            read: read(`${root}/ai/models/search?search=${segment(id)}`, 'Workers AI model'),
          },
        ];
      case 'vectorize':
        return [
          {
            label: 'Index',
            read: read(`${root}/vectorize/v2/indexes/${segment(id)}`, 'Vectorize index'),
          },
        ];
      case 'dns':
        return [
          { label: 'Zone', read: read(`/zones/${segment(id)}`, 'Zone') },
          {
            label: 'DNS records',
            read: read(`/zones/${segment(id)}/dns_records?per_page=100`, 'DNS records'),
          },
        ];
    }
  }
}
