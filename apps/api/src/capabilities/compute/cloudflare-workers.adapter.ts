import { cloudflareAuth } from '../../credentials/cloudflare-auth';
import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { cloudflarePage, type FetchLike } from '../http';

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/** One Worker script as `GET /accounts/{account_id}/workers/scripts` returns it. */
type WorkerScript = {
  /** The script name: what the Worker is deployed as. */
  readonly id: string;
  readonly etag?: string;
  readonly created_on?: string;
  readonly modified_on?: string;
  readonly handlers?: readonly string[];
};

export type CloudflareWorkersOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Worker scripts in one Cloudflare account (Capability `compute`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/workers/scripts` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token. The endpoint
 * returns the whole collection (its only query parameter is `tags`), so one
 * request lists every script.
 * Headroom is `'unknown'`: the free Workers request allowance has no usage
 * endpoint, only the dashboard.
 * https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/list/
 */
export class CloudflareWorkersComputeAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'compute' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareWorkersOptions) {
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

    const page = await cloudflarePage<WorkerScript[]>(
      this.fetchImpl,
      `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/workers/scripts`,
      cloudflareAuth(credentials),
      'Cloudflare Workers script list',
    );
    const resources: InventoryResource[] = page.result.map((script) => ({
      id: script.id,
      kind: 'worker-script',
      name: script.id,
      ...inventoryMetadata({
        Created: script.created_on,
        Updated: script.modified_on,
        Handlers: script.handlers,
        ETag: script.etag,
      }),
    }));

    return { resources, headroom: 'unknown' };
  }
}
