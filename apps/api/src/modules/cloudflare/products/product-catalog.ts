import type {
  Capability,
  CloudflarePagingStyle,
  CloudflareProductId,
  CloudflareProductSummary,
} from '@ostia/contracts';

/**
 * One Cloudflare product this module serves.
 *
 * Every entry names its own upstream paging style and the actions it owns:
 * the products differ in how they page and what they can do, so nothing is
 * shared by assumption. `kinds` is the resource vocabulary the inventory and
 * detail routes use.
 */
export type CloudflareProductDefinition = {
  readonly id: CloudflareProductId;
  readonly label: string;
  readonly capability: Capability;
  readonly kinds: readonly string[];
  readonly paging: CloudflarePagingStyle;
  readonly actions: readonly string[];
};

/**
 * The eight product entries of the manifest (Workers and Workers AI are two
 * surfaces of one product area but keep their own capability and paging).
 *
 * Paging is proved by each list endpoint:
 * - R2 buckets: `result_info.cursor`
 * - D1 databases, Queues, Workers AI models, DNS zones: `result_info.total_pages`
 * - KV namespaces: `result_info.total_count`
 * - Worker scripts and Vectorize indexes: one collection
 */
export const CLOUDFLARE_PRODUCT_DEFINITIONS: readonly CloudflareProductDefinition[] = [
  {
    id: 'r2',
    label: 'R2',
    capability: 'storage',
    kinds: ['r2-bucket'],
    paging: 'cursor',
    actions: ['policy', 'issue-key', 'revoke-key'],
  },
  {
    id: 'd1',
    label: 'D1',
    capability: 'database',
    kinds: ['d1'],
    paging: 'page-total-pages',
    actions: ['create', 'delete'],
  },
  {
    id: 'kv',
    label: 'Workers KV',
    capability: 'cache',
    kinds: ['kv-namespace'],
    paging: 'page-total-count',
    actions: ['create', 'delete'],
  },
  {
    id: 'queues',
    label: 'Queues',
    capability: 'queue',
    kinds: ['queue'],
    paging: 'page-total-pages',
    actions: ['create', 'delete'],
  },
  {
    id: 'workers',
    label: 'Workers',
    capability: 'compute',
    kinds: ['worker-script'],
    paging: 'single',
    actions: ['delete'],
  },
  {
    id: 'workers-ai',
    label: 'Workers AI',
    capability: 'ai',
    kinds: ['workers-ai-model'],
    paging: 'page-total-pages',
    actions: ['run'],
  },
  {
    id: 'vectorize',
    label: 'Vectorize',
    capability: 'search',
    kinds: ['vectorize-index'],
    paging: 'single',
    actions: ['create', 'delete'],
  },
  {
    id: 'dns',
    label: 'DNS',
    capability: 'network',
    kinds: ['dns-zone'],
    paging: 'page-total-pages',
    actions: ['create-record', 'delete-record'],
  },
];

const byId = new Map(CLOUDFLARE_PRODUCT_DEFINITIONS.map((product) => [product.id, product]));

export function isCloudflareProductId(value: unknown): value is CloudflareProductId {
  return typeof value === 'string' && byId.has(value as CloudflareProductId);
}

export function productDefinition(id: CloudflareProductId): CloudflareProductDefinition {
  const product = byId.get(id);
  if (!product) throw new Error('Unknown Cloudflare product ' + id);
  return product;
}

/** The catalog entries the contracts expose, without any path state. */
export function productSummaries(): CloudflareProductSummary[] {
  return CLOUDFLARE_PRODUCT_DEFINITIONS.map((product) => ({ ...product }));
}
