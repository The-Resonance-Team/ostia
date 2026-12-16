import { cloudflareAuth } from '../../credentials/cloudflare-auth';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  ProvisionResult,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import type { FetchLike } from '../http';
import { identifierSegment } from '../http';
import { CLOUDFLARE_API_BASE, cloudflareRequest } from './http';

/** The resource kind this adapter provisions. */
export const D1_DATABASE_KIND = 'd1-database';

/** One D1 database as the create endpoint returns it. */
type D1Database = {
  readonly uuid: string;
  readonly name: string;
};

export type CloudflareD1ProvisionOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Creates and destroys D1 databases in one Cloudflare account (Capability
 * `database`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoints against `https://api.cloudflare.com/client/v4` with a Bearer token:
 * `POST /accounts/{account_id}/d1/database` with `{ name }` to create, and
 * `DELETE /accounts/{account_id}/d1/database/{uuid}` to destroy.
 * https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/
 * https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/delete/
 */
export class CloudflareD1ProvisionAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'database' as const;

  readonly provisionKinds = [{ kind: D1_DATABASE_KIND, inventoryKind: 'd1' }];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareD1ProvisionOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  /**
   * The created resource is all this adapter knows: the list endpoint is the
   * inventory adapters' job, so nothing is fetched here.
   */
  async inventory(): Promise<InventoryReport> {
    return { resources: [], headroom: 'unknown' };
  }

  async provision(
    input: {
      readonly action: 'create' | 'destroy';
      readonly kind: string;
      readonly name: string;
    },
    account?: AccountName,
  ): Promise<ProvisionResult> {
    if (input.kind !== D1_DATABASE_KIND) {
      throw new Error(
        `cloudflare does not provision kind "${input.kind}" for "database": expected "${D1_DATABASE_KIND}"`,
      );
    }
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const root = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/d1/database`;

    if (input.action === 'destroy') {
      await cloudflareRequest<null>(
        this.fetchImpl,
        `${root}/${identifierSegment(input.name, 'the resource name')}`,
        cloudflareAuth(credentials),
        'Cloudflare D1 database delete',
        {
          method: 'DELETE',
        },
      );
      return { kind: input.kind, name: input.name, action: 'destroy' };
    }

    const { result } = await cloudflareRequest<D1Database>(
      this.fetchImpl,
      root,
      cloudflareAuth(credentials),
      'Cloudflare D1 database create',
      { method: 'POST', body: { name: input.name } },
    );
    return {
      kind: input.kind,
      name: result?.name ?? input.name,
      resourceId: result?.uuid,
      action: 'create',
    };
  }
}
