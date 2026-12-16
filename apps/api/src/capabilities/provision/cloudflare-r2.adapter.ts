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
export const R2_BUCKET_KIND = 'r2-bucket';

/** One R2 bucket as the create endpoint returns it. */
type R2Bucket = {
  readonly name: string;
  readonly creation_date?: string;
  readonly jurisdiction?: string;
  readonly location?: string;
  readonly storage_class?: string;
};

export type CloudflareR2ProvisionOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Creates and destroys R2 buckets in one Cloudflare account (Capability
 * `storage`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoints against `https://api.cloudflare.com/client/v4` with a Bearer token:
 * `POST /accounts/{account_id}/r2/buckets` with `{ name }` to create, and
 * `DELETE /accounts/{account_id}/r2/buckets/{bucket_name}` to destroy (the
 * bucket must be empty).
 * https://developers.cloudflare.com/api/resources/r2/subresources/buckets/methods/create/
 * https://developers.cloudflare.com/api/resources/r2/subresources/buckets/methods/delete/
 */
export class CloudflareR2ProvisionAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'storage' as const;

  readonly provisionKinds = [{ kind: R2_BUCKET_KIND, inventoryKind: 'r2-bucket' }];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CloudflareR2ProvisionOptions) {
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
      readonly options?: Readonly<Record<string, unknown>>;
    },
    account?: AccountName,
  ): Promise<ProvisionResult> {
    if (input.kind !== R2_BUCKET_KIND) {
      throw new Error(
        `cloudflare does not provision kind "${input.kind}" for "storage": expected "${R2_BUCKET_KIND}"`,
      );
    }
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const root = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/r2/buckets`;

    const { jurisdiction, storageClass, location } = input.options ?? {};
    if (
      jurisdiction !== undefined &&
      !['default', 'eu', 'us', 'fedramp'].includes(String(jurisdiction))
    )
      throw new Error('Invalid R2 jurisdiction');
    if (
      storageClass !== undefined &&
      !['Standard', 'InfrequentAccess'].includes(String(storageClass))
    )
      throw new Error('Invalid R2 storage class');
    if (
      location !== undefined &&
      !['wnam', 'enam', 'weur', 'eeur', 'apac', 'oc'].includes(String(location))
    )
      throw new Error('Invalid R2 location');
    const headers =
      typeof jurisdiction === 'string' && jurisdiction !== 'default'
        ? { 'cf-r2-jurisdiction': jurisdiction }
        : undefined;

    if (input.action === 'destroy') {
      await cloudflareRequest<Record<string, never>>(
        this.fetchImpl,
        `${root}/${identifierSegment(input.name, 'the resource name')}`,
        cloudflareAuth(credentials),
        'Cloudflare R2 bucket delete',
        {
          method: 'DELETE',
          headers,
        },
      );
      return { kind: input.kind, name: input.name, action: 'destroy' };
    }

    const { result } = await cloudflareRequest<R2Bucket>(
      this.fetchImpl,
      root,
      cloudflareAuth(credentials),
      'Cloudflare R2 bucket create',
      { method: 'POST', headers, body: { name: input.name, storageClass, locationHint: location } },
    );
    return { kind: input.kind, name: result?.name ?? input.name, action: 'create' };
  }
}
