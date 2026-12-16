import {
  type CloudflareAuth,
  cloudflareAuth,
  cloudflareFetch,
  confirmCloudflareAccess,
} from '../../credentials/cloudflare-auth';
import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  ActInput,
  ActResult,
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import {
  cloudflarePage,
  cloudflarePages,
  identifierSegment,
  pathSegment,
  type FetchLike,
} from '../http';
import { kvValueAnswer } from './http';

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/** One Workers KV namespace as the list endpoint returns it. */
type KvNamespace = {
  readonly id: string;
  readonly title: string;
  readonly supports_url_encoding?: boolean;
};

export type CloudflareKvOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Workers KV namespaces in one Cloudflare account (Capability `cache`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/storage/kv/namespaces` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token, paged through
 * `page` while `result_info.total_count` is not reached.
 * https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/list/
 */
export class CloudflareKvCacheAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'cache' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareKvOptions) {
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
      'Cloudflare Workers KV namespace list',
    );
  }

  private async list(cloudflareAccountId: string, auth: CloudflareAuth): Promise<InventoryReport> {
    const resources: InventoryResource[] = [];
    let page = 1;
    for (;;) {
      const url = new URL(
        `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/storage/kv/namespaces`,
      );
      url.searchParams.set('page', String(page));

      const answer = await cloudflarePage<readonly KvNamespace[]>(
        this.fetchImpl,
        url.toString(),
        auth,
        'Cloudflare Workers KV namespace list',
      );
      resources.push(
        ...answer.result.map((namespace) => ({
          id: namespace.id,
          kind: 'kv-namespace',
          name: namespace.title,
          ...inventoryMetadata({ 'URL encoding': namespace.supports_url_encoding }),
        })),
      );

      // Stop on the last page; without a total one page is all we read.
      const total = answer.resultInfo?.total_count ?? 0;
      if (answer.result.length === 0 || page * (answer.resultInfo?.per_page ?? 20) >= total) {
        break;
      }
      page += 1;
    }

    // The list endpoint reports no usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }

  /**
   * Reads, writes or deletes one KV key:
   * `{ namespaceId, key, value, action?: 'put' | 'get' | 'delete' }` - `put`
   * is the default and needs a `value`.
   *
   * The value endpoint is one resource for all three verbs:
   * `GET`, `PUT` and `DELETE` `/accounts/{account_id}/storage/kv/namespaces/{namespace_id}/values/{key_name}`.
   * A write sends the value as `application/octet-stream`; a read returns the
   * raw value, which goes in the detail; a write or delete returns an envelope
   * with `success`, which becomes the detail too.
   * https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/subresources/values/
   */
  async act(input: ActInput, account?: AccountName): Promise<ActResult> {
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const namespaceId = typeof input.namespaceId === 'string' ? input.namespaceId : undefined;
    const key = typeof input.key === 'string' && input.key !== '' ? input.key : undefined;
    if (namespaceId === undefined || key === undefined) {
      throw new Error('cache act() needs a namespaceId and a key');
    }
    const action = input.action ?? 'put';
    if (action !== 'put' && action !== 'get' && action !== 'delete') {
      throw new Error(`cache act() does not know action "${String(action)}"`);
    }
    const value = typeof input.value === 'string' ? input.value : undefined;
    if (action === 'put' && value === undefined) {
      throw new Error('cache act() needs a value for a put');
    }

    // The namespace id and the key are caller-controlled path segments: encode
    // them and reject a path escape.
    const url = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/storage/kv/namespaces/${identifierSegment(namespaceId, 'the namespace id')}/values/${pathSegment(key, 'the key')}`;
    const response = await cloudflareFetch(
      this.fetchImpl,
      cloudflareAuth(credentials),
      `Cloudflare Workers KV value ${action}`,
      (cloudflareApiToken) => [
        url,
        {
          method: action === 'put' ? 'PUT' : action === 'get' ? 'GET' : 'DELETE',
          headers: {
            authorization: `Bearer ${cloudflareApiToken}`,
            ...(action === 'put' ? { 'content-type': 'application/octet-stream' } : {}),
          },
          ...(action === 'put' ? { body: value } : {}),
        },
      ],
    );
    const answer = await kvValueAnswer(response, `Cloudflare Workers KV value ${action}`, action);
    confirmCloudflareAccess(response);
    return {
      delivery: `${namespaceId}/${key}`,
      detail:
        action === 'get'
          ? { namespaceId, key, value: answer.value ?? null }
          : { namespaceId, key, success: answer.success ?? true },
    };
  }
}
