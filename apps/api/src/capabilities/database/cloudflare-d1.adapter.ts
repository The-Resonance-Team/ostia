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

/** One D1 database as the list endpoint returns it. */
type D1Database = {
  readonly uuid: string;
  readonly name: string;
  readonly created_at?: string;
  readonly version?: string;
  readonly jurisdiction?: string;
  readonly num_tables?: number;
  readonly file_size?: number;
};

export type D1DatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * D1 databases in one Cloudflare account (Capability `database`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/d1/database` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token, following
 * `result_info` pages.
 * https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/list/
 */
export class D1DatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'database' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: D1DatabaseOptions) {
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
      'Cloudflare D1 database list',
    );
  }

  private async list(cloudflareAccountId: string, auth: CloudflareAuth): Promise<InventoryReport> {
    const resources: InventoryResource[] = [];
    for (let pageNum = 1; ; pageNum += 1) {
      const url = new URL(`${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/d1/database`);
      url.searchParams.set('page', String(pageNum));
      url.searchParams.set('per_page', '100');

      const page = await cloudflarePage<readonly D1Database[]>(
        this.fetchImpl,
        url.toString(),
        auth,
        'Cloudflare D1 database list',
      );
      resources.push(
        ...page.result.map((database) => ({
          id: database.uuid,
          kind: 'd1',
          name: database.name,
          ...inventoryMetadata({
            Created: database.created_at,
            Version: database.version,
            Jurisdiction: database.jurisdiction,
            Tables: database.num_tables,
            'Size (bytes)': database.file_size,
          }),
        })),
      );

      const info = page.resultInfo;
      const totalPages = info?.total_pages;
      if (page.result.length === 0) break;
      if (totalPages !== undefined && pageNum >= totalPages) break;
      if (totalPages === undefined && (info?.per_page ?? 0) > page.result.length) break;
    }

    // The list endpoint reports no row usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }
}
