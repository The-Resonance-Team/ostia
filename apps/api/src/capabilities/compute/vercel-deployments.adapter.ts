import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';

/** The Vercel API root (Bearer token). */
export const VERCEL_API_BASE = 'https://api.vercel.com';

/** The page size the deployment list requests. */
const LIMIT = 100;

/** One deployment as `GET /v7/deployments` returns it, trimmed to what the adapter reads. */
type VercelDeployment = {
  readonly uid: string;
  readonly id?: string;
  readonly name: string;
  readonly url?: string | null;
  readonly readyState?: string;
  readonly projectId?: string;
  readonly target?: string | null;
  readonly created?: number;
};

/** The pagination metadata of the deployment list. */
type VercelPagination = {
  readonly count: number;
  /** Timestamp that must be used to request the next page; null on the last page. */
  readonly next: number | null;
  readonly prev: number | null;
};

type VercelDeploymentsPage = {
  readonly deployments: readonly VercelDeployment[];
  readonly pagination: VercelPagination;
};

export type VercelDeploymentsOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Deployments of the Vercel user or team (Capability `compute`).
 *
 * Credentials: `vercelToken`.
 * Endpoint: `GET /v7/deployments` against `https://api.vercel.com` with
 * `Authorization: Bearer <token>`. The list is paginated by timestamp:
 * each answer carries `pagination.next`, which the next request passes as
 * `until` (`limit=100` sets the page size).
 * Headroom is `'unknown'`: the API reports no plan allowance here.
 * https://vercel.com/docs/rest-api/reference/endpoints/deployments/list-deployments
 *
 * The task brief named `/v6/deployments`; Vercel's current OpenAPI document
 * (https://openapi.vercel.sh) publishes the list as `/v7/deployments`, and
 * both paths answer identically, so the documented v7 path is used.
 */
export class VercelDeploymentsAdapter implements CapabilityAdapter {
  readonly provider = 'vercel' as const;
  readonly capability = 'compute' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: VercelDeploymentsOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { vercelToken } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['vercelToken'],
    );

    const resources: InventoryResource[] = [];
    const seen = new Set<string>();
    const seenCursors = new Set<number>();
    let until: number | undefined;
    for (;;) {
      const url = new URL(`${VERCEL_API_BASE}/v7/deployments`);
      url.searchParams.set('limit', String(LIMIT));
      if (until !== undefined) url.searchParams.set('until', String(until));

      const response = await this.fetchImpl(url.toString(), {
        headers: { authorization: `Bearer ${vercelToken}` },
      });
      const page = await jsonResult<VercelDeploymentsPage>(response, 'Vercel deployment list');
      for (const deployment of page.deployments) {
        const id = deployment.uid;
        if (seen.has(id)) continue;
        seen.add(id);
        resources.push({
          id,
          kind: 'vercel-deployment',
          name: deployment.name,
          ...inventoryMetadata({
            Status: deployment.readyState,
            Environment: deployment.target,
            Hostname: deployment.url,
            'Project ID': deployment.projectId,
            Created: deployment.created,
          }),
        });
      }

      // `pagination.next` is the `until` timestamp of the next page; a null
      // (last page) or an already-seen cursor ends the walk.
      const next = page.pagination.next;
      if (next === null || page.deployments.length === 0 || seenCursors.has(next)) break;
      seenCursors.add(next);
      until = next;
    }

    return { resources, headroom: 'unknown' };
  }
}
