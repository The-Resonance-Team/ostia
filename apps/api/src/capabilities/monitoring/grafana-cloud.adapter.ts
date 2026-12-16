import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';

/** The Grafana Cloud (grafana.com) API root, org-scoped (Bearer token). */
export const GRAFANA_CLOUD_API_BASE = 'https://grafana.com/api';

/** One stack as `GET /orgs/{org}/instances` returns it. */
type GrafanaStack = {
  readonly id: number;
  readonly slug: string;
  readonly name?: string;
  readonly orgSlug?: string;
  readonly status?: string;
  readonly url?: string;
  readonly regionSlug?: string;
};

/** One page of `GET /orgs/{org}/instances`. */
type GrafanaStacksPage = {
  readonly items?: readonly GrafanaStack[];
  readonly total?: number;
  readonly page?: number;
  readonly pages?: number;
};

export type GrafanaCloudMonitoringOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Grafana Cloud stacks of the organization (Capability `monitoring`).
 *
 * Credentials: `grafanaCloudApiToken` (a Cloud Access Policy token) and
 * `grafanaCloudStackId` (the organization slug, e.g. `xiro`; the documented
 * API path is org-scoped: `/orgs/{org}/instances`).
 * Endpoint against `https://grafana.com/api` with
 * `Authorization: Bearer <cloud access policy token>`:
 * - `GET /orgs/{org}/instances` - the organization's stacks (one page; the
 *   endpoint defaults to `pageSize=1000000` and rejects an explicit
 *   `pageSize` query parameter with 409).
 * Headroom is `'unknown'`: `GET /orgs/{org}/billed-usage?month=&year=` reports
 * billed usage per dimension, not a plan's remaining allowance.
 * https://grafana.com/docs/grafana-cloud/developer-resources/api-reference/cloud-api/
 */
export class GrafanaCloudMonitoringAdapter implements CapabilityAdapter {
  readonly provider = 'grafana-cloud' as const;
  readonly capability = 'monitoring' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: GrafanaCloudMonitoringOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { grafanaCloudApiToken, grafanaCloudStackId } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['grafanaCloudApiToken', 'grafanaCloudStackId'],
    );
    const org = encodeURIComponent(grafanaCloudStackId);

    const response = await this.fetchImpl(`${GRAFANA_CLOUD_API_BASE}/orgs/${org}/instances`, {
      headers: { authorization: `Bearer ${grafanaCloudApiToken}` },
    });
    const page = await jsonResult<GrafanaStacksPage>(response, 'Grafana Cloud stack list');

    const resources: InventoryResource[] = (page.items ?? []).map((stack) => ({
      id: String(stack.id),
      kind: 'grafana-stack',
      name: stack.slug,
      ...(stack.url ? { consoleUrl: stack.url } : {}),
      ...inventoryMetadata({
        Name: stack.name,
        Slug: stack.slug,
        Organization: stack.orgSlug ?? grafanaCloudStackId,
        Region: stack.regionSlug,
        Status: stack.status,
      }),
    }));

    return { resources, headroom: 'unknown' };
  }
}
