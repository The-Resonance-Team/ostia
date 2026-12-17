import { Injectable } from '@nestjs/common';
import type {
  InventoryMetadata,
  TursoInventoryReport,
  TursoInventoryResource,
  TursoOrganizationState,
} from '@ostia/contracts';
import type { TursoAccountDocument } from '../account';
import { TursoApiError, isTursoPermissionRejection, tursoFailureMessage } from '../errors';
import { TURSO_API_BASE, tursoJson, type TursoFetch } from '../http';

export type TursoInventoryOptions = {
  readonly fetch?: TursoFetch;
  readonly timeoutMs?: number;
};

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
type TursoOrganization = { readonly name: string; readonly slug: string; readonly type?: string };

/** `GET /v1/organizations/{slug}/usage`: the plan's allowances. */
type TursoOrganizationUsage = {
  readonly organization?: { readonly usage?: { readonly databases?: number } };
};

/**
 * Turso database inventory for one Account, across its organizations.
 *
 * Each organization is read on its own: a denied database list keeps the
 * organizations that answered and marks the report partial, but a report
 * where nothing answered is the error, never an empty success. The usage read
 * only feeds headroom: a 403 there leaves it unknown instead of zero.
 */
@Injectable()
export class TursoInventoryService {
  private readonly fetchImpl: TursoFetch;
  private readonly timeoutMs: number;

  constructor(options: TursoInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(document: TursoAccountDocument): Promise<TursoInventoryReport> {
    const base = {
      fetchImpl: this.fetchImpl,
      apiToken: document.apiToken,
      timeoutMs: this.timeoutMs,
    };
    const { value: organizations } = await tursoJson<readonly TursoOrganization[]>({
      ...base,
      url: `${TURSO_API_BASE}/v1/organizations`,
      operation: 'Turso organization list',
    });
    if (!Array.isArray(organizations))
      throw new TursoApiError('malformed', 'Turso organization list returned no list');
    const scoped = organizations.filter(
      (organization) =>
        document.scope.organizationSlug === undefined ||
        organization.slug === document.scope.organizationSlug,
    );

    const resources: TursoInventoryResource[] = [];
    const states: TursoOrganizationState[] = [];
    const warnings: string[] = [];
    let answered = 0;
    let firstFailure: unknown;
    // A usage failure only leaves headroom unknown; resource completeness is
    // decided by the database lists alone.
    let partial = false;

    for (const organization of scoped) {
      const slug = encodeURIComponent(organization.slug);
      let databases: readonly TursoDatabase[];
      try {
        const { value: page } = await tursoJson<TursoDatabasesPage>({
          ...base,
          url: `${TURSO_API_BASE}/v1/organizations/${slug}/databases`,
          operation: 'Turso database list',
        });
        databases = page.databases ?? [];
        answered += 1;
      } catch (error) {
        if (firstFailure === undefined) firstFailure = error;
        partial = true;
        const message = tursoFailureMessage(error);
        states.push({
          slug: organization.slug,
          name: organization.name,
          databases: 0,
          headroomPercent: null,
          message,
        });
        warnings.push(`Could not read Turso organization ${organization.slug}. ${message}`);
        continue;
      }

      const inScope = databases.filter(
        (database) => document.scope.group === undefined || database.group === document.scope.group,
      );
      resources.push(
        ...inScope.map((database) => ({
          id: database.DbId ?? database.Name,
          service: 'database' as const,
          kind: 'turso-database',
          name: database.Name,
          consoleUrl: `https://app.turso.tech/${encodeURIComponent(organization.slug)}/databases`,
          metadata: metadata({
            Organization: organization.slug,
            Hostname: database.Hostname,
            Group: database.group,
            'Primary region': database.primaryRegion,
          }),
        })),
      );

      const allowance = await this.databaseAllowance(base, slug);
      if (allowance.state === 'unavailable') warnings.push(allowance.message);
      states.push({
        slug: organization.slug,
        name: organization.name,
        databases: inScope.length,
        // The allowance belongs to the organization: a scope narrows what is
        // shown, never how much of the plan is already used.
        headroomPercent:
          allowance.state === 'unavailable'
            ? null
            : remainingPercent(databases.length, allowance.allowed),
        ...(allowance.state === 'unavailable' ? { message: allowance.message } : {}),
      });
    }

    // Nothing answered and at least one organization failed: the failure is
    // the report, not a partial list that happens to be empty.
    if (answered === 0 && firstFailure !== undefined && scoped.length > 0) throw firstFailure;
    // One unknown organization makes the whole headroom unknown: the most
    // constrained organization cannot be named.
    const headrooms = states.map(({ headroomPercent }) => headroomPercent);
    const headroomPercent = headrooms.some((value) => value === null)
      ? null
      : headrooms.length > 0
        ? Math.min(...(headrooms as number[]))
        : null;
    return {
      account: document.account,
      services: [
        {
          service: 'database',
          state: partial ? 'partial' : 'ok',
          ...(warnings[0] === undefined ? {} : { message: warnings[0] }),
        },
      ],
      organizations: states,
      resources,
      partial,
      warnings,
      headroomPercent,
    };
  }

  /** The plan's database allowance, or an explained unknown. */
  private async databaseAllowance(
    base: { fetchImpl: TursoFetch; apiToken: string; timeoutMs: number },
    slug: string,
  ): Promise<
    { state: 'ok'; allowed: number | undefined } | { state: 'unavailable'; message: string }
  > {
    try {
      const { value } = await tursoJson<TursoOrganizationUsage>({
        ...base,
        url: `${TURSO_API_BASE}/v1/organizations/${slug}/usage`,
        operation: 'Turso organization usage',
      });
      return { state: 'ok', allowed: value.organization?.usage?.databases };
    } catch (error) {
      const message = isTursoPermissionRejection(error)
        ? `Turso refused the usage of ${slug}; its headroom is unknown.`
        : `Turso usage for ${slug} is unavailable. ${tursoFailureMessage(error)}`;
      return { state: 'unavailable', message };
    }
  }
}

function remainingPercent(used: number, allowed: number | undefined): number | null {
  if (allowed === undefined || allowed <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor(((allowed - used) / allowed) * 100)));
}

function metadata(entries: Record<string, unknown>): Record<string, InventoryMetadata> {
  const result: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
