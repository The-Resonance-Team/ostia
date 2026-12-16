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
export const KV_NAMESPACE_KIND = 'kv-namespace';

/** One Workers KV namespace as the create endpoint returns it. */
type KvNamespace = {
  readonly id: string;
  readonly title: string;
};

export type CloudflareKvProvisionOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Creates and destroys Workers KV namespaces in one Cloudflare account
 * (Capability `cache`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoints against `https://api.cloudflare.com/client/v4` with a Bearer token:
 * `POST /accounts/{account_id}/storage/kv/namespaces` with `{ title }` to
 * create, and `DELETE /accounts/{account_id}/storage/kv/namespaces/{namespace_id}`
 * to destroy.
 * https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/create/
 * https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/delete/
 */
export class CloudflareKvProvisionAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'cache' as const;

  readonly provisionKinds = [{ kind: KV_NAMESPACE_KIND, inventoryKind: 'kv-namespace' }];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareKvProvisionOptions) {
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
    if (input.kind !== KV_NAMESPACE_KIND) {
      throw new Error(
        `cloudflare does not provision kind "${input.kind}" for "cache": expected "${KV_NAMESPACE_KIND}"`,
      );
    }
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const root = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/storage/kv/namespaces`;

    if (input.action === 'destroy') {
      await cloudflareRequest<null>(
        this.fetchImpl,
        `${root}/${identifierSegment(input.name, 'the resource name')}`,
        cloudflareAuth(credentials),
        'Cloudflare Workers KV namespace delete',
        {
          method: 'DELETE',
        },
      );
      return { kind: input.kind, name: input.name, action: 'destroy' };
    }

    const { result } = await cloudflareRequest<KvNamespace>(
      this.fetchImpl,
      root,
      cloudflareAuth(credentials),
      'Cloudflare Workers KV namespace create',
      { method: 'POST', body: { title: input.name } },
    );
    return {
      kind: input.kind,
      name: result?.title ?? input.name,
      resourceId: result?.id,
      action: 'create',
    };
  }
}
