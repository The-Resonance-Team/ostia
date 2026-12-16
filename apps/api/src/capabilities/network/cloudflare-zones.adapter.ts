import { cloudflareAuth, type CloudflareAuth } from '../../credentials/cloudflare-auth';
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

/** The page size the zone list requests (the endpoint caps per_page at 50). */
const PER_PAGE = 50;

/** One zone as `GET /zones` returns it, trimmed to the fields the adapter reads. */
type Zone = {
  readonly id: string;
  readonly name: string;
  readonly status?: string;
  readonly type?: string;
  readonly paused?: boolean;
};

export type CloudflareZonesOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * DNS zones one Cloudflare token can see (Capability `network`).
 *
 * Credentials: `cloudflareApiToken` and an optional `cloudflareAccountId`.
 * Endpoint: `GET /zones` against `https://api.cloudflare.com/client/v4` with
 * a Bearer token, following `result_info` pages (`page`, `per_page=50`).
 * Headroom is `'unknown'`: the zone list reports no plan allowance.
 * https://developers.cloudflare.com/api/resources/zones/methods/list/
 */
export class CloudflareZonesNetworkAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'network' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareZonesOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.credentials.get(this.capability, account);
    requireCredentials(credentials, this.provider, this.capability, ['cloudflareApiToken']);

    const auth = cloudflareAuth(credentials);
    if (typeof auth === 'string')
      return {
        resources: await this.list(auth, credentials.cloudflareAccountId),
        headroom: 'unknown',
      };
    const reports = await Promise.allSettled(
      auth.map((candidate) => this.list([candidate], credentials.cloudflareAccountId)),
    );
    const zones = new Map<string, InventoryResource>();
    for (const report of reports) {
      if (report.status === 'fulfilled') {
        for (const zone of report.value) {
          if (!zones.has(zone.id)) zones.set(zone.id, zone);
        }
      }
    }
    if (reports.every((report) => report.status === 'rejected'))
      throw reports[0]?.reason ?? new Error('No Cloudflare token can read zones');
    return { resources: [...zones.values()], headroom: 'unknown' };
  }

  private async list(auth: CloudflareAuth, accountId?: string): Promise<InventoryResource[]> {
    const resources: InventoryResource[] = [];
    for (let pageNum = 1; ; pageNum += 1) {
      const url = new URL(`${CLOUDFLARE_API_BASE}/zones`);
      if (accountId) url.searchParams.set('account.id', accountId);
      url.searchParams.set('page', String(pageNum));
      url.searchParams.set('per_page', String(PER_PAGE));

      const page = await cloudflarePage<readonly Zone[]>(
        this.fetchImpl,
        url.toString(),
        auth,
        'Cloudflare zone list',
      );
      resources.push(
        ...page.result.map((zone) => ({
          id: zone.id,
          kind: 'dns-zone',
          name: zone.name,
          ...inventoryMetadata({ Status: zone.status, Type: zone.type, Paused: zone.paused }),
        })),
      );

      const info = page.resultInfo;
      const totalPages = info?.total_pages;
      if (page.result.length === 0) break;
      if (totalPages !== undefined && pageNum >= totalPages) break;
      if (totalPages === undefined && (info?.per_page ?? 0) > page.result.length) break;
    }

    return resources;
  }
}
