import type { InventoryResource } from '../../providers/capability-adapter';
import { ociRequest, type OciSignatureCredentials } from '../oci-signature';
import { jsonResult, type FetchLike } from '../http';

/** The Usage API host: `https://usageapi.{region}.oci.oraclecloud.com`. */
export const OCI_USAGE_HOST = (region: string) => `https://usageapi.${region}.oci.oraclecloud.com`;

/** The Usage API version segment. */
export const OCI_USAGE_API_VERSION = '20200107';

/** How many days of cost the inventory reads back from now. */
const WINDOW_DAYS = 30;

/** One cost line as `POST /20200107/usage` returns it, trimmed to the fields read here. */
type CostItem = {
  readonly service?: string | null;
  readonly skuName?: string | null;
  readonly computedAmount?: number | null;
  readonly currency?: string | null;
  readonly timeUsageStarted?: string | null;
};

/** The Usage API answer. Pagination is carried by the response headers. */
type UsageAnswer = {
  readonly items?: readonly CostItem[];
};

export type OracleCloudCostsOptions = {
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature and the cost window; defaults to now. */
  readonly date?: Date;
  /** The signed Credentials and region, already resolved by the caller. */
  readonly signed: OciSignatureCredentials & { readonly oracleRegion: string };
  /** The tenancy whose usage is read. */
  readonly tenancy: string;
};

/**
 * Billing cost lines for one OCI tenancy, as Inventory resources of kind `cost`.
 *
 * `POST /20200107/usage` against `https://usageapi.{region}.oci.oraclecloud.com`
 * with a signed JSON body `{tenantId, timeUsageStarted, timeUsageEnded,
 * granularity: "DAILY", queryType: "COST", groupBy}`, paginated with `opc-next-page`.
 * Each cost line is named `<service> <sku-name> <day> <amount> <currency>`.
 * Requires `read usage-report` in the tenancy.
 * https://docs.oracle.com/iaas/api/#/en/usage/20200107/UsageSummary/RequestSummarizedUsages
 */
export async function listOracleCloudCosts({
  fetch: fetchImpl,
  date,
  signed,
  tenancy,
}: OracleCloudCostsOptions): Promise<InventoryResource[]> {
  const fetchCall =
    fetchImpl ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const now = date ?? new Date();
  // DAILY accepts day precision only, and the end is exclusive.
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  const started = new Date(end.getTime() - WINDOW_DAYS * 86_400_000);
  const body = JSON.stringify({
    tenantId: tenancy,
    timeUsageStarted: started.toISOString(),
    timeUsageEnded: end.toISOString(),
    granularity: 'DAILY',
    queryType: 'COST',
    groupBy: ['service', 'skuName', 'currency'],
  });
  const signal = AbortSignal.timeout(6000);
  const resources = new Map<string, InventoryResource>();
  const seenTokens = new Set<string>();
  let nextPageToken: string | undefined;
  do {
    const url = new URL(`${OCI_USAGE_HOST(signed.oracleRegion)}/${OCI_USAGE_API_VERSION}/usage`);
    if (nextPageToken) url.searchParams.set('page', nextPageToken);
    const response = await ociRequest((target, init) => fetchCall(target, { ...init, signal }), {
      method: 'POST',
      url,
      credentials: signed,
      body,
      date,
    });
    const answer = await jsonResult<UsageAnswer>(response, 'Oracle Cloud usage summary');
    for (const item of answer.items ?? []) {
      const service = item.service ?? 'unknown-service';
      const sku = item.skuName ?? 'unknown-sku';
      const amount = item.computedAmount ?? 'unknown amount';
      const currency = item.currency ?? '';
      const day = (item.timeUsageStarted ?? '').slice(0, 10);
      const id = `${service}:${sku}:${day}:${currency}:${amount}`;
      resources.set(id, {
        id,
        kind: 'cost',
        name: `${service} ${sku} ${day} ${amount} ${currency}`.trim(),
      });
    }
    nextPageToken = response.headers.get('opc-next-page') || undefined;
    if (nextPageToken !== undefined && seenTokens.has(nextPageToken)) break;
    if (nextPageToken !== undefined) seenTokens.add(nextPageToken);
  } while (nextPageToken !== undefined);
  return [...resources.values()];
}
