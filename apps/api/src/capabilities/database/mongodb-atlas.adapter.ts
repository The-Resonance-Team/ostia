import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { digestGet } from './digest';
import { jsonResult, type FetchLike } from '../http';

/** The Atlas Administration API root. */
export const ATLAS_API_BASE = 'https://cloud.mongodb.com/api/atlas/v2';

/** The clusters resource version the list request asks for. */
export const ATLAS_CLUSTERS_ACCEPT = 'application/vnd.atlas.2024-08-05+json';
/** The projects (groups) resource version the list request asks for. */
export const ATLAS_GROUPS_ACCEPT = 'application/vnd.atlas.2023-01-01+json';

/** One project as `GET /groups` returns it. */
type AtlasGroup = { readonly id?: string; readonly name?: string };

/** One cluster as `GET /groups/{groupId}/clusters` returns it. */
type AtlasCluster = {
  readonly id?: string;
  readonly name: string;
  readonly clusterType?: string;
  readonly stateName?: string;
  readonly paused?: boolean;
  readonly groupId?: string;
};

type AtlasPage<T> = { readonly results?: readonly T[]; readonly totalCount?: number };

export type AtlasDatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Atlas clusters in every project the API key can see (Capability `database`).
 *
 * Credentials: `mongodbAtlasPublicKey` and `mongodbAtlasPrivateKey`.
 * Endpoints against `https://cloud.mongodb.com/api/atlas/v2`, with HTTP Digest
 * auth (public key as username, private key as password):
 * - `GET /groups` - the projects the key can see;
 * - `GET /groups/{groupId}/clusters` - each project's clusters, paginated with
 *   `pageNum`/`itemsPerPage`.
 * https://www.mongodb.com/docs/atlas/reference/api-resources-spec/v2/
 */
export class AtlasDatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'mongodb-atlas' as const;
  readonly capability = 'database' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: AtlasDatabaseOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { mongodbAtlasPublicKey, mongodbAtlasPrivateKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['mongodbAtlasPublicKey', 'mongodbAtlasPrivateKey'],
    );
    const auth = { username: mongodbAtlasPublicKey, password: mongodbAtlasPrivateKey };

    const groups = await this.page<AtlasGroup>('/groups', ATLAS_GROUPS_ACCEPT, auth);
    const resources: InventoryResource[] = [];
    for (const group of groups) {
      if (group.id === undefined) continue;
      const clusters = await this.page<AtlasCluster>(
        `/groups/${encodeURIComponent(group.id)}/clusters`,
        ATLAS_CLUSTERS_ACCEPT,
        auth,
      );
      resources.push(
        ...clusters.map((cluster) => ({
          id: cluster.id ?? `${group.id}/${cluster.name}`,
          kind: 'atlas-cluster',
          name: cluster.name,
          ...(group.id
            ? {
                consoleUrl: `https://cloud.mongodb.com/v2/${encodeURIComponent(group.id)}#/clusters`,
              }
            : {}),
          ...inventoryMetadata({
            Project: group.name,
            'Cluster type': cluster.clusterType,
            Status: cluster.stateName,
            Paused: cluster.paused,
          }),
        })),
      );
    }

    // The rate-limit headers are per request, not a plan allowance.
    return { resources, headroom: 'unknown' };
  }

  /** Every result of one paginated Atlas list endpoint. */
  private async page<T>(
    path: string,
    accept: string,
    auth: { readonly username: string; readonly password: string },
  ): Promise<readonly T[]> {
    const results: T[] = [];
    for (let pageNum = 1; ; pageNum += 1) {
      const url = new URL(`${ATLAS_API_BASE}${path}`);
      url.searchParams.set('pageNum', String(pageNum));
      url.searchParams.set('itemsPerPage', '500');
      const response = await digestGet(this.fetchImpl, url.toString(), {
        ...auth,
        headers: { accept },
      });
      const page = await jsonResult<AtlasPage<T>>(response, 'MongoDB Atlas list');
      const items = page.results ?? [];
      results.push(...items);
      const total = page.totalCount;
      if (items.length === 0) break;
      if (total !== undefined && results.length >= total) break;
      if (total === undefined && items.length < 500) break;
    }
    return results;
  }
}
