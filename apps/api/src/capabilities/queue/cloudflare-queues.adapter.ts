import { type CloudflareAuth, cloudflareAuth } from '../../credentials/cloudflare-auth';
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

/** One Queue as the list endpoint returns it. */
type CloudflareQueue = {
  readonly queue_id: string;
  readonly queue_name: string;
  readonly created_on?: string;
  readonly modified_on?: string;
  readonly consumers_total_count?: number;
  readonly producers_total_count?: number;
};

export type CloudflareQueuesOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Queues in one Cloudflare account (Capability `queue`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/queues` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token, paged through
 * `page` while `result_info.total_pages` is not reached.
 * https://developers.cloudflare.com/api/resources/queues/methods/list/
 */
export class CloudflareQueuesQueueAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'queue' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareQueuesOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );

    return cloudflarePages(
      cloudflareAuth(credentials),
      (auth) => this.list(cloudflareAccountId, auth),
      'Cloudflare Queues list',
    );
  }

  private async list(cloudflareAccountId: string, auth: CloudflareAuth): Promise<InventoryReport> {
    const resources: InventoryResource[] = [];
    let page = 1;
    for (;;) {
      const url = new URL(`${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/queues`);
      url.searchParams.set('page', String(page));

      const answer = await cloudflarePage<readonly CloudflareQueue[]>(
        this.fetchImpl,
        url.toString(),
        auth,
        'Cloudflare Queues list',
      );
      resources.push(
        ...answer.result.map((queue) => ({
          id: queue.queue_id,
          kind: 'queue',
          name: queue.queue_name,
          ...inventoryMetadata({
            Created: queue.created_on,
            Updated: queue.modified_on,
            Consumers: queue.consumers_total_count,
            Producers: queue.producers_total_count,
          }),
        })),
      );

      // Stop on the last page; without a page count one page is all we read.
      const totalPages = answer.resultInfo?.total_pages ?? 0;
      if (answer.result.length === 0 || page >= totalPages) break;
      page += 1;
    }

    // The list endpoint reports no usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }
}
