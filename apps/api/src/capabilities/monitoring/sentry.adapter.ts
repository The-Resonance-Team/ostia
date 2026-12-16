import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, nextPageUrl, type FetchLike } from '../http';

/** The Sentry API root (Bearer auth token). */
export const SENTRY_API_BASE = 'https://sentry.io/api/0';

/** One project as `GET /organizations/{org}/projects/` returns it. */
type SentryProject = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
  readonly platform?: string;
  readonly status?: string;
};

/** One organization as `GET /organizations/` returns it. */
type SentryOrganization = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
  readonly status?: { readonly id?: string };
};

export type SentryMonitoringOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Sentry projects in every organization the auth token can see
 * (Capability `monitoring`).
 *
 * Credentials: `sentryAuthToken`.
 * Endpoints against `https://sentry.io/api/0`, all with
 * `Authorization: Bearer <auth token>`:
 * - `GET /organizations/` - the organizations the token can see;
 * - `GET /organizations/{org}/projects/` - each organization's projects,
 *   paginated with the `Link` header (`rel="next"`, `results="true"`,
 *   `cursor`), `per_page=100` (the maximum).
 * Headroom is `'unknown'`: the API documents per-request rate limits
 * (`X-Sentry-Rate-Limit-*` headers), not a plan's event allowance.
 * The region-specific host (us.sentry.io, de.sentry.io) serves the same paths
 * with lower latency; sentry.io is the documented default host.
 * https://docs.sentry.io/api/organizations/list-an-organizations-projects/
 */
export class SentryMonitoringAdapter implements CapabilityAdapter {
  readonly provider = 'sentry' as const;
  readonly capability = 'monitoring' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: SentryMonitoringOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { sentryAuthToken } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['sentryAuthToken'],
    );
    const headers = { authorization: `Bearer ${sentryAuthToken}` };

    const organizations = await this.list<SentryOrganization>(
      `${SENTRY_API_BASE}/organizations/?per_page=100`,
      headers,
      'Sentry organization list',
    );
    const resources: InventoryResource[] = [];
    for (const organization of organizations) {
      const slug = encodeURIComponent(organization.slug);
      const projects = await this.list<SentryProject>(
        `${SENTRY_API_BASE}/organizations/${slug}/projects/?per_page=100`,
        headers,
        'Sentry project list',
      );
      resources.push(
        ...projects.map((project) => ({
          id: project.id,
          kind: 'sentry-project',
          name: project.slug,
          ...inventoryMetadata({
            Organization: organization.slug,
            Name: project.name,
            Slug: project.slug,
            Platform: project.platform,
            Status: project.status,
          }),
        })),
      );
    }

    return { resources, headroom: 'unknown' };
  }

  /** Every result of one Sentry list endpoint, following the Link header. */
  private async list<T>(
    url: string,
    headers: Readonly<Record<string, string>>,
    operation: string,
  ): Promise<readonly T[]> {
    const results: T[] = [];
    const seen = new Set<string>();
    let next: string | undefined = url;
    while (next !== undefined && !seen.has(next)) {
      seen.add(next);
      const response = await this.fetchImpl(next, { headers });
      const page = await jsonResult<readonly T[]>(response, operation);
      results.push(...page);
      next = nextPageUrl(response.headers.get('link'));
    }
    return results;
  }
}
