import { Injectable } from '@nestjs/common';
import type {
  CloudflareInventoryMetadata,
  CloudflareInventoryResource,
  CloudflareInventoryResponse,
  CloudflareProductId,
  CloudflareProductInventory,
  R2Jurisdiction,
} from '@ostia/contracts';
import type { AuditActor } from '../../../platform/identity/principal';
import { CLOUDFLARE_PRODUCT_DEFINITIONS } from './product-catalog';
import { CloudflareProductAccess, type CloudflareAccountAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';
import {
  decodePageCursor,
  decodeProviderCursor,
  nextPageCursor,
  nextProviderCursor,
} from './product-paging';

type ProductPage = {
  readonly resources: readonly CloudflareInventoryResource[];
  readonly next?: string;
};

type PageOptions = {
  readonly jurisdiction?: R2Jurisdiction;
};

type R2Bucket = {
  readonly name: string;
  readonly creation_date?: string;
  readonly jurisdiction?: string;
  readonly location?: string;
  readonly storage_class?: string;
};

type D1Database = {
  readonly uuid: string;
  readonly name: string;
  readonly created_at?: string;
  readonly version?: string;
  readonly jurisdiction?: string;
  readonly num_tables?: number;
  readonly file_size?: number;
};

type KvNamespace = {
  readonly id: string;
  readonly title: string;
  readonly supports_url_encoding?: boolean;
};

type Queue = {
  readonly queue_id: string;
  readonly queue_name: string;
  readonly created_on?: string;
  readonly modified_on?: string;
  readonly consumers_total_count?: number;
  readonly producers_total_count?: number;
};

type WorkerScript = {
  readonly id: string;
  readonly etag?: string;
  readonly created_on?: string;
  readonly modified_on?: string;
  readonly handlers?: readonly string[];
};

type WorkersAiModel = {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly task?: { readonly name?: string };
  readonly source?: number;
  readonly created_at?: string;
};

type VectorizeIndex = {
  readonly name?: string;
  readonly description?: string;
  readonly created_on?: string;
  readonly modified_on?: string;
  readonly config?: {
    readonly dimensions?: number;
    readonly metric?: string;
    readonly preset?: string;
  };
};

type Zone = {
  readonly id: string;
  readonly name: string;
  readonly status?: string;
  readonly type?: string;
  readonly paused?: boolean;
};

function metadata(
  entries: Readonly<Record<string, unknown>>,
): Readonly<Record<string, CloudflareInventoryMetadata>> | undefined {
  const kept = Object.entries(entries).filter(
    ([, value]) => value !== undefined && value !== null && value !== '',
  );
  if (kept.length === 0) return undefined;
  return Object.fromEntries(kept) as Record<string, CloudflareInventoryMetadata>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function consoleUrl(accountId: string, path: string): string {
  return `https://dash.cloudflare.com/${accountId}/${path}`;
}

/**
 * Cloudflare product inventory.
 *
 * Every product pages with its own upstream convention (see
 * `product-catalog.ts`), and one product's failure never hides the others:
 * the combined read settles each product separately and reports the failure
 * in that product's entry.
 */
@Injectable()
export class CloudflareInventoryService {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
  ) {}

  /** Every product's first page; partial when at least one product fails. */
  async all(
    workspaceId: string,
    actor: AuditActor,
    options: PageOptions = {},
  ): Promise<CloudflareInventoryResponse> {
    const access = await this.access.resolve(workspaceId, actor);
    const settled = await Promise.allSettled(
      CLOUDFLARE_PRODUCT_DEFINITIONS.map(
        async ({ id }) => await this.pageFor(access, id, undefined, options),
      ),
    );
    const products: CloudflareProductInventory[] = settled.map((entry, index) => {
      const product = CLOUDFLARE_PRODUCT_DEFINITIONS[index]!.id;
      if (entry.status === 'fulfilled') return { product, state: 'ok', ...entry.value };
      return { product, state: 'failed', resources: [], error: errorMessage(entry.reason) };
    });
    return {
      account: access.account,
      accountId: access.accountId,
      products,
      partial: products.some(({ state }) => state !== 'ok'),
    };
  }

  /** One product's page; a failure is answered in the entry, not thrown away. */
  async one(
    workspaceId: string,
    actor: AuditActor,
    product: CloudflareProductId,
    cursor?: string,
    options: PageOptions = {},
  ): Promise<CloudflareProductInventory> {
    const access = await this.access.resolve(workspaceId, actor);
    try {
      return { product, state: 'ok', ...(await this.pageFor(access, product, cursor, options)) };
    } catch (error) {
      return { product, state: 'failed', resources: [], error: errorMessage(error) };
    }
  }

  private async pageFor(
    access: CloudflareAccountAccess,
    product: CloudflareProductId,
    cursor: string | undefined,
    options: PageOptions,
  ): Promise<ProductPage> {
    switch (product) {
      case 'r2':
        return await this.r2(access, cursor, options.jurisdiction ?? 'default');
      case 'd1':
        return await this.d1(access, cursor);
      case 'kv':
        return await this.kv(access, cursor);
      case 'queues':
        return await this.queues(access, cursor);
      case 'workers':
        return await this.workers(access);
      case 'workers-ai':
        return await this.workersAi(access, cursor);
      case 'vectorize':
        return await this.vectorize(access);
      case 'dns':
        return await this.dns(access, cursor);
    }
  }

  /** R2 pages with `result_info.cursor`; the jurisdiction is a request header. */
  private async r2(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
    jurisdiction: R2Jurisdiction,
  ): Promise<ProductPage> {
    const providerCursor = decodeProviderCursor(cursor);
    const query =
      providerCursor === undefined ? '' : `?cursor=${encodeURIComponent(providerCursor)}`;
    const answer = await this.http.request<{ buckets?: readonly R2Bucket[] }>(
      access,
      `/accounts/${access.accountId}/r2/buckets${query}`,
      jurisdiction === 'default'
        ? 'Cloudflare R2 bucket list'
        : `Cloudflare R2 bucket list (${jurisdiction})`,
      jurisdiction === 'default' ? {} : { headers: { 'cf-r2-jurisdiction': jurisdiction } },
    );
    const next = answer.resultInfo?.cursor;
    return {
      resources: (answer.result.buckets ?? []).map((bucket) => ({
        id: bucket.name,
        product: 'r2',
        kind: 'r2-bucket',
        name: bucket.name,
        consoleUrl: consoleUrl(
          access.accountId,
          `r2/${jurisdiction}/buckets/${encodeURIComponent(bucket.name)}`,
        ),
        metadata: metadata({
          Created: bucket.creation_date,
          Jurisdiction: bucket.jurisdiction ?? jurisdiction,
          Location: bucket.location,
          'Storage class': bucket.storage_class,
        }),
      })),
      ...(next ? { next: nextProviderCursor(next) } : {}),
    };
  }

  /** D1 pages with `page`/`per_page` and stops on `total_pages`. */
  private async d1(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
  ): Promise<ProductPage> {
    const page = decodePageCursor(cursor);
    const answer = await this.http.request<readonly D1Database[]>(
      access,
      `/accounts/${access.accountId}/d1/database?page=${page}&per_page=100`,
      'Cloudflare D1 database list',
    );
    const totalPages = answer.resultInfo?.total_pages;
    const more =
      answer.result.length > 0 &&
      (totalPages === undefined ? answer.result.length === 100 : page < totalPages);
    return {
      resources: answer.result.map((database) => ({
        id: database.uuid,
        product: 'd1',
        kind: 'd1',
        name: database.name,
        consoleUrl: consoleUrl(
          access.accountId,
          `workers/d1/databases/${encodeURIComponent(database.uuid)}`,
        ),
        metadata: metadata({
          Created: database.created_at,
          Version: database.version,
          Jurisdiction: database.jurisdiction,
          Tables: database.num_tables,
          'Size (bytes)': database.file_size,
        }),
      })),
      ...(more ? { next: nextPageCursor(page + 1) } : {}),
    };
  }

  /** KV pages with `page` and stops once `page * per_page` reaches `total_count`. */
  private async kv(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
  ): Promise<ProductPage> {
    const page = decodePageCursor(cursor);
    const answer = await this.http.request<readonly KvNamespace[]>(
      access,
      `/accounts/${access.accountId}/storage/kv/namespaces?page=${page}`,
      'Cloudflare Workers KV namespace list',
    );
    const perPage = answer.resultInfo?.per_page ?? 20;
    const total = answer.resultInfo?.total_count ?? 0;
    return {
      resources: answer.result.map((namespace) => ({
        id: namespace.id,
        product: 'kv',
        kind: 'kv-namespace',
        name: namespace.title,
        consoleUrl: consoleUrl(
          access.accountId,
          `workers/kv/namespaces/${encodeURIComponent(namespace.id)}`,
        ),
        metadata: metadata({ 'URL encoding': namespace.supports_url_encoding }),
      })),
      ...(answer.result.length > 0 && page * perPage < total
        ? { next: nextPageCursor(page + 1) }
        : {}),
    };
  }

  /** Queues pages with `page` and stops on `total_pages`. */
  private async queues(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
  ): Promise<ProductPage> {
    const page = decodePageCursor(cursor);
    const answer = await this.http.request<readonly Queue[]>(
      access,
      `/accounts/${access.accountId}/queues?page=${page}`,
      'Cloudflare Queues list',
    );
    const totalPages = answer.resultInfo?.total_pages ?? 0;
    return {
      resources: answer.result.map((queue) => ({
        id: queue.queue_id,
        product: 'queues',
        kind: 'queue',
        name: queue.queue_name,
        consoleUrl: consoleUrl(
          access.accountId,
          `workers/queues/${encodeURIComponent(queue.queue_name)}`,
        ),
        metadata: metadata({
          Created: queue.created_on,
          Updated: queue.modified_on,
          Consumers: queue.consumers_total_count,
          Producers: queue.producers_total_count,
        }),
      })),
      ...(answer.result.length > 0 && page < totalPages ? { next: nextPageCursor(page + 1) } : {}),
    };
  }

  /** Worker scripts are one collection: the endpoint has no paging parameter. */
  private async workers(access: CloudflareAccountAccess): Promise<ProductPage> {
    const answer = await this.http.request<WorkerScript[]>(
      access,
      `/accounts/${access.accountId}/workers/scripts`,
      'Cloudflare Workers script list',
    );
    return {
      resources: answer.result.map((script) => ({
        id: script.id,
        product: 'workers',
        kind: 'worker-script',
        name: script.id,
        consoleUrl: consoleUrl(
          access.accountId,
          `workers/services/view/${encodeURIComponent(script.id)}`,
        ),
        metadata: metadata({
          Created: script.created_on,
          Updated: script.modified_on,
          Handlers: script.handlers,
          ETag: script.etag,
        }),
      })),
    };
  }

  /** Workers AI models page with `page`/`per_page` and stop on `total_pages`. */
  private async workersAi(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
  ): Promise<ProductPage> {
    const page = decodePageCursor(cursor);
    const answer = await this.http.request<readonly WorkersAiModel[]>(
      access,
      `/accounts/${access.accountId}/ai/models/search?page=${page}&per_page=100`,
      'Cloudflare Workers AI model search',
    );
    const totalPages = answer.resultInfo?.total_pages;
    const more =
      answer.result.length > 0 &&
      (totalPages === undefined ? answer.result.length === 100 : page < totalPages);
    return {
      resources: answer.result.map((model) => ({
        id: model.id,
        product: 'workers-ai',
        kind: 'workers-ai-model',
        name: model.name,
        consoleUrl: consoleUrl(
          access.accountId,
          `ai/workers-ai/models/${encodeURIComponent(model.id)}`,
        ),
        metadata: metadata({
          Description: model.description,
          Task: model.task?.name,
          Source: model.source,
          Created: model.created_at,
        }),
      })),
      ...(more ? { next: nextPageCursor(page + 1) } : {}),
    };
  }

  /** Vectorize indexes are one collection. */
  private async vectorize(access: CloudflareAccountAccess): Promise<ProductPage> {
    const answer = await this.http.request<VectorizeIndex[]>(
      access,
      `/accounts/${access.accountId}/vectorize/v2/indexes`,
      'Cloudflare Vectorize indexes',
    );
    return {
      resources: answer.result.flatMap((index) =>
        index.name
          ? [
              {
                id: index.name,
                product: 'vectorize' as const,
                kind: 'vectorize-index',
                name: index.name,
                consoleUrl: consoleUrl(
                  access.accountId,
                  `vectorize/indexes/${encodeURIComponent(index.name)}`,
                ),
                metadata: metadata({
                  Description: index.description,
                  Created: index.created_on,
                  Updated: index.modified_on,
                  Dimensions: index.config?.dimensions,
                  Metric: index.config?.metric,
                  Preset: index.config?.preset,
                }),
              },
            ]
          : [],
      ),
    };
  }

  /** Zones page with `page`/`per_page=50` and stop on `total_pages`. */
  private async dns(
    access: CloudflareAccountAccess,
    cursor: string | undefined,
  ): Promise<ProductPage> {
    const page = decodePageCursor(cursor);
    const answer = await this.http.request<readonly Zone[]>(
      access,
      `/zones?account.id=${access.accountId}&page=${page}&per_page=50`,
      'Cloudflare zone list',
    );
    const totalPages = answer.resultInfo?.total_pages;
    const more =
      answer.result.length > 0 &&
      (totalPages === undefined ? answer.result.length === 50 : page < totalPages);
    return {
      resources: answer.result.map((zone) => ({
        id: zone.id,
        product: 'dns',
        kind: 'dns-zone',
        name: zone.name,
        consoleUrl: consoleUrl(access.accountId, `zones/${encodeURIComponent(zone.id)}`),
        metadata: metadata({ Status: zone.status, Type: zone.type, Paused: zone.paused }),
      })),
      ...(more ? { next: nextPageCursor(page + 1) } : {}),
    };
  }
}
