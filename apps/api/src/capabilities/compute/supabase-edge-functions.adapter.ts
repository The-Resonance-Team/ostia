import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';

/** The Supabase Management API root (Bearer access token). */
export const SUPABASE_API_BASE = 'https://api.supabase.com/v1';

/** One edge function as `GET /projects/{ref}/functions` returns it. */
type EdgeFunction = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
  readonly status?: string;
  readonly version?: number;
  readonly created_at?: number;
  readonly updated_at?: number;
};

export type SupabaseEdgeFunctionsOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Edge functions of one Supabase project (Capability `compute`).
 *
 * Credentials: `supabaseAccessToken` and `supabaseProjectRef`.
 * Endpoint: `GET /v1/projects/{ref}/functions` against
 * `https://api.supabase.com` with a Bearer access token.
 * Headroom is `'unknown'`: the free-plan limits are not part of the function list.
 * https://supabase.com/docs/reference/api/v1-list-all-functions
 */
export class SupabaseEdgeFunctionsAdapter implements CapabilityAdapter {
  readonly provider = 'supabase' as const;
  readonly capability = 'compute' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: SupabaseEdgeFunctionsOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { supabaseAccessToken, supabaseProjectRef } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['supabaseAccessToken', 'supabaseProjectRef'],
    );

    const url = `${SUPABASE_API_BASE}/projects/${supabaseProjectRef}/functions`;
    const response = await this.fetchImpl(url, {
      headers: { authorization: `Bearer ${supabaseAccessToken}` },
    });
    const functions = await jsonResult<readonly EdgeFunction[]>(
      response,
      'Supabase edge function list',
    );
    const resources: InventoryResource[] = functions.map((fn) => ({
      id: fn.id,
      kind: 'edge-function',
      name: fn.slug,
      consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(supabaseProjectRef)}/functions`,
      ...inventoryMetadata({
        Name: fn.name,
        Slug: fn.slug,
        Status: fn.status,
        Version: fn.version,
        Created: fn.created_at,
        Updated: fn.updated_at,
      }),
    }));

    return { resources, headroom: 'unknown' };
  }
}
