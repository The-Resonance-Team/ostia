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
export const QUEUE_KIND = 'queue';

/** One Queue as the create endpoint returns it. */
type CloudflareQueue = {
  readonly queue_id: string;
  readonly queue_name: string;
};

export type CloudflareQueuesProvisionOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Creates and destroys Queues in one Cloudflare account (Capability `queue`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoints against `https://api.cloudflare.com/client/v4` with a Bearer token:
 * `POST /accounts/{account_id}/queues` with `{ queue_name }` to create, and
 * `DELETE /accounts/{account_id}/queues/{queue_id}` to destroy.
 * https://developers.cloudflare.com/api/resources/queues/methods/create/
 * https://developers.cloudflare.com/api/resources/queues/methods/delete/
 */
export class CloudflareQueuesProvisionAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'queue' as const;

  readonly provisionKinds = [{ kind: QUEUE_KIND, inventoryKind: 'queue' }];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareQueuesProvisionOptions) {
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
    if (input.kind !== QUEUE_KIND) {
      throw new Error(
        `cloudflare does not provision kind "${input.kind}" for "queue": expected "${QUEUE_KIND}"`,
      );
    }
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const root = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/queues`;

    if (input.action === 'destroy') {
      await cloudflareRequest<null>(
        this.fetchImpl,
        `${root}/${identifierSegment(input.name, 'the resource name')}`,
        cloudflareAuth(credentials),
        'Cloudflare Queues delete',
        {
          method: 'DELETE',
        },
      );
      return { kind: input.kind, name: input.name, action: 'destroy' };
    }

    const { result } = await cloudflareRequest<CloudflareQueue>(
      this.fetchImpl,
      root,
      cloudflareAuth(credentials),
      'Cloudflare Queues create',
      { method: 'POST', body: { queue_name: input.name } },
    );
    return {
      kind: input.kind,
      name: result?.queue_name ?? input.name,
      resourceId: result?.queue_id,
      action: 'create',
    };
  }
}
