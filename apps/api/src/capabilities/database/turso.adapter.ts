import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { headroomPercent, jsonResult, type FetchLike } from '../http';

/** The Turso Platform API root (Bearer platform token). */
export const TURSO_API_BASE = 'https://api.turso.tech';

/** One database as `GET /v1/organizations/{slug}/databases` returns it. */
type TursoDatabase = {
  readonly Name: string;
  readonly DbId?: string;
  readonly Hostname?: string;
  readonly group?: string;
  readonly primaryRegion?: string;
};

type TursoDatabasesPage = { readonly databases?: readonly TursoDatabase[] };

/** One organization as `GET /v1/organizations` returns it. */
type TursoOrganization = {
  readonly name: string;
  readonly slug: string;
  readonly type?: 'personal' | 'team';
};

/** `GET /v1/organizations/{slug}/usage`: the plan's allowances. */
type TursoOrganizationUsage = {
  readonly organization?: {
    readonly usage?: {
      /** The database allowance of the plan. */
      readonly databases?: number;
    };
  };
};

export type TursoDatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Turso databases across the account's organizations (Capability `database`).
 *
 * Credentials: `tursoApiToken`.
 * Endpoints against `https://api.turso.tech`, all with
 * `Authorization: Bearer <platform token>`:
 * - `GET /v1/organizations` - the organizations the token can see;
 * - `GET /v1/organizations/{slug}/databases` - each organization's databases;
 * - `GET /v1/organizations/{slug}/usage` - the plan's database allowance, for
 *   headroom (a failed usage call only makes that organization's headroom
 *   unknown; the database list already answered).
 * https://docs.turso.tech/api-reference/databases/list
 */
export class TursoDatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'turso' as const;
  readonly capability = 'database' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: TursoDatabaseOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { tursoApiToken } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['tursoApiToken'],
    );
    const headers = { authorization: `Bearer ${tursoApiToken}` };

    const organizationsResponse = await this.fetchImpl(`${TURSO_API_BASE}/v1/organizations`, {
      headers,
    });
    const organizations = await jsonResult<readonly TursoOrganization[]>(
      organizationsResponse,
      'Turso organization list',
    );

    const resources: InventoryResource[] = [];
    const headrooms: (number | 'unknown')[] = [];
    for (const organization of organizations) {
      const slug = encodeURIComponent(organization.slug);
      const databasesResponse = await this.fetchImpl(
        `${TURSO_API_BASE}/v1/organizations/${slug}/databases`,
        { headers },
      );
      const page = await jsonResult<TursoDatabasesPage>(databasesResponse, 'Turso database list');
      const databases = page.databases ?? [];
      resources.push(
        ...databases.map((database) => ({
          id: database.DbId ?? database.Name,
          kind: 'turso-database',
          name: database.Name,
          ...inventoryMetadata({
            Hostname: database.Hostname,
            Group: database.group,
            'Primary region': database.primaryRegion,
          }),
        })),
      );

      const allowed = await this.databaseAllowance(slug, headers);
      headrooms.push(
        allowed === undefined ? 'unknown' : headroomPercent(databases.length, allowed),
      );
    }

    // The most constrained organization decides the headroom; one unknown
    // organization makes the whole answer unknown rather than guessing.
    const headroom = headrooms.includes('unknown')
      ? 'unknown'
      : headrooms.length > 0
        ? Math.min(...(headrooms as number[]))
        : 'unknown';
    return { resources, headroom };
  }

  /** The plan's database allowance, or undefined when the usage call fails. */
  private async databaseAllowance(
    slug: string,
    headers: Readonly<Record<string, string>>,
  ): Promise<number | undefined> {
    const response = await this.fetchImpl(`${TURSO_API_BASE}/v1/organizations/${slug}/usage`, {
      headers,
    });
    if (!response.ok) return undefined;
    const usage = (await response.json().catch(() => undefined)) as
      | TursoOrganizationUsage
      | undefined;
    return usage?.organization?.usage?.databases;
  }
}
