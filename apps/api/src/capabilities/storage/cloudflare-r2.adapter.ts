import { cloudflareAuth, type CloudflareAuth } from '../../credentials/cloudflare-auth';
import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { cloudflarePage, cloudflarePages, type FetchLike } from '../http';

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

function bucketListOperation(jurisdiction?: string) {
  return jurisdiction ? `Cloudflare R2 bucket list (${jurisdiction})` : 'Cloudflare R2 bucket list';
}

/** One R2 bucket as the list endpoint returns it. */
type R2Bucket = {
  readonly name: string;
  readonly creation_date?: string;
  readonly jurisdiction?: string;
  readonly location?: string;
  readonly storage_class?: string;
};

export type CloudflareR2Options = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * R2 buckets in one Cloudflare account (Capability `storage`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/r2/buckets` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token, following
 * `result_info.cursor` until the last page.
 * https://developers.cloudflare.com/api/resources/r2/subresources/buckets/methods/list/
 */
export class CloudflareR2StorageAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'storage' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareR2Options) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(
    account?: AccountName,
    options?: { includeRegions?: boolean },
  ): Promise<InventoryReport> {
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );

    const list = (jurisdiction?: string) =>
      cloudflarePages(
        cloudflareAuth(credentials),
        (auth) => this.list(cloudflareAccountId, auth, jurisdiction),
        bucketListOperation(jurisdiction),
      );
    if (!options?.includeRegions) {
      return {
        resources: await list(),
        headroom: 'unknown',
      };
    }

    const jurisdictions = ['default', 'eu', 'us', 'fedramp'];
    const reports = await Promise.allSettled(jurisdictions.map(list));
    const available = reports.filter((entry) => entry.status === 'fulfilled');
    if (!available.length) {
      const first = reports[0];
      if (first.status === 'rejected') throw first.reason;
    }
    const resources = new Map(
      available.flatMap((entry) =>
        entry.value.map(
          (bucket) =>
            [
              JSON.stringify([bucket.id, bucket.metadata?.Jurisdiction ?? 'default']),
              bucket,
            ] as const,
        ),
      ),
    );
    const warnings = reports.flatMap((entry, index) =>
      entry.status === 'rejected'
        ? [`R2 did not return buckets for the ${jurisdictions[index]} jurisdiction.`]
        : [],
    );
    return {
      resources: [...resources.values()],
      headroom: 'unknown',
      ...(warnings.length ? { warnings } : {}),
    };
  }

  private async list(
    accountId: string,
    token: CloudflareAuth,
    jurisdiction?: string,
  ): Promise<InventoryResource[]> {
    const resources: InventoryResource[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const url = new URL(
        `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(accountId)}/r2/buckets`,
      );
      if (cursor !== undefined) url.searchParams.set('cursor', cursor);

      const page = await cloudflarePage<{ buckets?: readonly R2Bucket[] }>(
        this.fetchImpl,
        url.toString(),
        token,
        bucketListOperation(jurisdiction),
        jurisdiction
          ? {
              headers: { 'cf-r2-jurisdiction': jurisdiction },
              signal: AbortSignal.timeout(8000),
              redirect: 'error',
            }
          : undefined,
      );
      resources.push(
        ...(page.result.buckets ?? []).map((bucket) => ({
          id: bucket.name,
          kind: 'r2-bucket',
          name: bucket.name,
          ...inventoryMetadata({
            Created: bucket.creation_date,
            Jurisdiction: bucket.jurisdiction ?? jurisdiction,
            Location: bucket.location,
            'Storage class': bucket.storage_class,
          }),
        })),
      );

      // A repeated cursor would loop forever; stop when the page does not move.
      cursor = page.resultInfo?.cursor || undefined;
      if (cursor !== undefined && seen.has(cursor)) break;
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);

    return resources;
  }
}
