import type {
  CloudflareInventoryResponse,
  CloudflareProductCatalog,
  CloudflareProductId,
  CloudflareProductInventory,
  CloudflareProductPathState,
  CloudflareProductSummary,
  R2Jurisdiction,
} from '@ostia/contracts';

/** The product order the workspace shows: the manifest's product boundaries. */
export const PRODUCT_ORDER: readonly CloudflareProductId[] = [
  'r2',
  'd1',
  'kv',
  'queues',
  'workers',
  'workers-ai',
  'vectorize',
  'dns',
];

const LABELS: Readonly<Record<CloudflareProductId, string>> = {
  r2: 'R2',
  d1: 'D1',
  kv: 'Workers KV',
  queues: 'Queues',
  workers: 'Workers',
  'workers-ai': 'Workers AI',
  vectorize: 'Vectorize',
  dns: 'DNS',
};

export function productLabel(id: CloudflareProductId): string {
  return LABELS[id];
}

const R2_JURISDICTIONS: readonly R2Jurisdiction[] = ['default', 'eu', 'us', 'fedramp'];

/** An R2 jurisdiction from inventory metadata, or undefined when it is not one. */
export function r2JurisdictionOf(value: unknown): R2Jurisdiction | undefined {
  return typeof value === 'string' && (R2_JURISDICTIONS as readonly string[]).includes(value)
    ? (value as R2Jurisdiction)
    : undefined;
}

/** The catalog entry for one product, if the API listed it. */
export function productSummary(
  catalog: CloudflareProductCatalog | undefined,
  id: CloudflareProductId,
): CloudflareProductSummary | undefined {
  return catalog?.products.find((product) => product.id === id);
}

/**
 * The state of one R2 issuance path.
 *
 * A missing catalog answer is treated as disabled: the UI never enables a path
 * on a guess.
 */
export function r2PathState(
  catalog: CloudflareProductCatalog | undefined,
  path: 'existing-bucket' | 'new-bucket',
): CloudflareProductPathState {
  return (
    catalog?.r2?.paths[path] ?? {
      status: 'disabled',
      reason: 'The R2 policy has not been read yet.',
    }
  );
}

/** One field a product action's form collects. */
export type ActionField = {
  readonly name: string;
  readonly label: string;
  readonly required?: boolean;
  readonly numeric?: boolean;
};

/** The fields one product action accepts; nothing is guessed past the API. */
export function actionFields(product: CloudflareProductId, action: string): readonly ActionField[] {
  if (action === 'delete' || action === 'delete-record') return [];
  switch (`${product}.${action}`) {
    case 'd1.create':
      return [{ name: 'name', label: 'Database name', required: true }];
    case 'kv.create':
      return [{ name: 'title', label: 'Namespace title', required: true }];
    case 'queues.create':
      return [{ name: 'queue_name', label: 'Queue name', required: true }];
    case 'vectorize.create':
      return [
        { name: 'name', label: 'Index name', required: true },
        { name: 'dimensions', label: 'Dimensions', numeric: true },
      ];
    case 'workers-ai.run':
      return [
        { name: 'model', label: 'Model', required: true },
        { name: 'prompt', label: 'Prompt', required: true },
      ];
    case 'dns.create-record':
      return [
        { name: 'type', label: 'Record type', required: true },
        { name: 'name', label: 'Record name', required: true },
        { name: 'content', label: 'Record content', required: true },
      ];
    default:
      return [];
  }
}

/**
 * The existing resource an action addresses by id.
 *
 * A DNS record lives inside a zone, so creating one needs the zone id just as
 * deleting a resource needs its own id.
 */
export function actionResource(
  product: CloudflareProductId,
  action: string,
): { readonly label: string } | undefined {
  if (product === 'dns' && action === 'create-record') return { label: 'Zone ID' };
  if (action === 'delete' || action === 'delete-record') return { label: 'Resource ID' };
  return undefined;
}

export type InventoryCounts = {
  readonly products: number;
  readonly ok: number;
  readonly failed: number;
  readonly disabled: number;
  readonly resources: number;
};

/** What one inventory answer holds, counted per product state. */
export function inventoryCounts(report: CloudflareInventoryResponse | undefined): InventoryCounts {
  const products = report?.products ?? [];
  return {
    products: products.length,
    ok: products.filter(({ state }) => state === 'ok').length,
    failed: products.filter(({ state }) => state === 'failed').length,
    disabled: products.filter(({ state }) => state === 'disabled').length,
    resources: products.reduce((total, entry) => total + entry.resources.length, 0),
  };
}

/** One product's entry in an inventory answer. */
export function productInventory(
  report: CloudflareInventoryResponse | undefined,
  id: CloudflareProductId,
): CloudflareProductInventory | undefined {
  return report?.products.find((entry) => entry.product === id);
}

/**
 * Appends one more page of the same product to its previous entry.
 *
 * Paging is per product: only the requested product changes, every other
 * product keeps the page it already showed.
 */
export function mergeProductPage(
  report: CloudflareInventoryResponse,
  page: CloudflareProductInventory,
): CloudflareInventoryResponse {
  const products = report.products.map((entry) =>
    entry.product === page.product
      ? { ...page, resources: [...entry.resources, ...page.resources] }
      : entry,
  );
  return {
    ...report,
    products,
    partial: products.some(({ state }) => state !== 'ok'),
  };
}
