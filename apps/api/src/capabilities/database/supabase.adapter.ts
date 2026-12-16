import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, ProviderHttpError, type FetchLike } from '../http';

/** The Supabase Management API root (Bearer access token). */
export const SUPABASE_API_BASE = 'https://api.supabase.com/v1';

/** One project as `GET /projects` returns it. */
type SupabaseProject = {
  readonly id: string;
  readonly ref?: string;
  readonly name?: string;
  readonly region?: string;
  readonly organization_slug?: string;
  readonly status?: string;
  readonly created_at?: string;
};

export type SupabaseDatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Supabase projects (Capability `database`).
 *
 * Credentials: `supabaseAccessToken` and `supabaseProjectRef` (the project the
 * control center acts on; the list itself is account-wide).
 * Endpoint: `GET /projects` against `https://api.supabase.com/v1` with
 * `Authorization: Bearer <access token>`.
 * Headroom is `'unknown'`: the free-plan limits are not part of the project list.
 * https://supabase.com/docs/reference/api/v1-list-all-projects
 */
export class SupabaseDatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'supabase' as const;
  readonly capability = 'database' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: SupabaseDatabaseOptions) {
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

    const response = await this.fetchImpl(`${SUPABASE_API_BASE}/projects`, {
      headers: { authorization: `Bearer ${supabaseAccessToken}` },
    });
    const projects = await jsonResult<readonly SupabaseProject[]>(
      response,
      'Supabase project list',
    );
    if (!projects.some((project) => (project.ref ?? project.id) === supabaseProjectRef))
      throw new ProviderHttpError(
        'The configured Supabase project is not visible to this token.',
        403,
      );
    const resources: InventoryResource[] = projects.map((project) => ({
      id: project.ref ?? project.id,
      kind: 'supabase-project',
      name: project.name ?? project.ref ?? project.id,
      ...(project.ref
        ? {
            consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(project.ref)}`,
          }
        : {}),
      ...inventoryMetadata({
        Region: project.region,
        Status: project.status,
        Organization: project.organization_slug,
        Created: project.created_at,
      }),
    }));

    return { resources, headroom: 'unknown' };
  }
}
