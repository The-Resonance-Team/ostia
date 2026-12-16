import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
  ProvisionInput,
  ProvisionResult,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, ProviderHttpError, type FetchLike } from '../http';

/** The Supabase Management API root. */
export const SUPABASE_API_BASE = 'https://api.supabase.com/v1';

/** One Storage bucket as the Management API returns it. */
type StorageBucket = {
  readonly id: string;
  readonly name: string;
  readonly public?: boolean;
  readonly owner?: string;
  readonly created_at?: string;
  readonly updated_at?: string;
};

export type SupabaseBucketsOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Storage buckets of one Supabase project (Capability `storage`).
 *
 * Credentials: `supabaseAccessToken` and `supabaseProjectRef`.
 * Endpoint: `GET /v1/projects/{ref}/storage/buckets` against
 * `https://api.supabase.com` with a Bearer access token.
 * https://supabase.com/docs/reference/api/v1-list-all-buckets
 */
export class SupabaseBucketsStorageAdapter implements CapabilityAdapter {
  readonly provider = 'supabase' as const;
  readonly capability = 'storage' as const;
  readonly provisionKinds = [{ kind: 'storage-bucket', inventoryKind: 'storage-bucket' }];

  provisionConfigured(account: AccountName) {
    try {
      return !!this.credentials.get(this.capability, account).supabaseStorageServiceKey;
    } catch {
      // Missing required Credentials means provision is not configured - a
      // boolean answer, never a crash that takes readiness down with it.
      return false;
    }
  }

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: SupabaseBucketsOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async provision(input: ProvisionInput, account?: AccountName): Promise<ProvisionResult> {
    if (input.kind !== 'storage-bucket' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(input.name))
      throw new Error('Invalid Supabase bucket name');
    const { supabaseProjectRef, supabaseStorageServiceKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['supabaseProjectRef', 'supabaseStorageServiceKey'],
    );
    if (!/^[a-z0-9]{20}$/.test(supabaseProjectRef))
      throw new Error('Invalid Supabase project reference');
    const root = `https://${supabaseProjectRef}.supabase.co/storage/v1/bucket`;
    const create = input.action === 'create';
    const response = await this.fetchImpl(
      create ? root : `${root}/${encodeURIComponent(input.name)}`,
      {
        method: create ? 'POST' : 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          apikey: supabaseStorageServiceKey,
          authorization: `Bearer ${supabaseStorageServiceKey}`,
          'content-type': 'application/json',
        },
        ...(create
          ? { body: JSON.stringify({ id: input.name, name: input.name, public: false }) }
          : {}),
      },
    );
    if (!response.ok && (create || response.status !== 404))
      throw new ProviderHttpError(`Supabase bucket ${input.action} failed`, response.status);
    return { action: input.action, kind: input.kind, resourceId: input.name, name: input.name };
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { supabaseAccessToken, supabaseProjectRef } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['supabaseAccessToken', 'supabaseProjectRef'],
    );

    const url = `${SUPABASE_API_BASE}/projects/${supabaseProjectRef}/storage/buckets`;
    const response = await this.fetchImpl(url, {
      headers: { authorization: `Bearer ${supabaseAccessToken}` },
    });
    const buckets = await jsonResult<readonly StorageBucket[]>(
      response,
      'Supabase storage bucket list',
    );
    const resources: InventoryResource[] = buckets.map((bucket) => ({
      id: bucket.id,
      kind: 'storage-bucket',
      name: bucket.name,
      consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(supabaseProjectRef)}/storage/buckets/${encodeURIComponent(bucket.id)}`,
      ...inventoryMetadata({
        Public: bucket.public,
        Created: bucket.created_at,
        Updated: bucket.updated_at,
      }),
    }));

    // The list endpoint reports no usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }
}
