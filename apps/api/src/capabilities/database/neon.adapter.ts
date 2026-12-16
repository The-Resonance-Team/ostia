import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';

/** The Neon API root (Bearer API key). */
export const NEON_API_BASE = 'https://console.neon.tech/api/v2';

/** One project as `GET /projects` returns it. */
type NeonProject = {
  readonly id: string;
  readonly name?: string;
  readonly region_id?: string;
  readonly platform_id?: string;
  readonly pg_version?: number;
  readonly org_id?: string;
  readonly created_at?: string;
};

type NeonProjectsPage = {
  readonly projects?: readonly NeonProject[];
  readonly pagination?: { readonly cursor?: string };
};

export type NeonDatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Neon projects (Capability `database`).
 *
 * Credentials: `neonApiKey`.
 * Endpoint: `GET /projects` against `https://console.neon.tech/api/v2` with
 * `Authorization: Bearer <api key>`, following `pagination.cursor`.
 * Headroom is `'unknown'`: the API has no usage/limits endpoint that returns
 * the free plan's remaining allowance without a plan lookup.
 * https://neon.com/docs/reference/api/projects/list-projects
 */
export class NeonDatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'neon' as const;
  readonly capability = 'database' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: NeonDatabaseOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { neonApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['neonApiKey'],
    );

    const resources: InventoryResource[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const url = new URL(`${NEON_API_BASE}/projects`);
      url.searchParams.set('limit', '400');
      if (cursor !== undefined) url.searchParams.set('cursor', cursor);

      const response = await this.fetchImpl(url.toString(), {
        headers: { authorization: `Bearer ${neonApiKey}` },
      });
      const page = await jsonResult<NeonProjectsPage>(response, 'Neon project list');
      resources.push(
        ...(page.projects ?? []).map((project) => ({
          id: project.id,
          kind: 'neon-project',
          name: project.name ?? project.id,
          ...inventoryMetadata({
            Region: project.region_id,
            Platform: project.platform_id,
            'Postgres version': project.pg_version,
            'Organization ID': project.org_id,
            Created: project.created_at,
          }),
        })),
      );

      // A repeated cursor would loop forever; stop when the page does not move.
      cursor = page.pagination?.cursor || undefined;
      if (cursor !== undefined && seen.has(cursor)) break;
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);

    return { resources, headroom: 'unknown' };
  }
}
