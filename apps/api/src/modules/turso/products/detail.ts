import { Injectable } from '@nestjs/common';
import type { TursoDetailSection, TursoResourceDetail } from '@ostia/contracts';
import type { TursoAccountDocument } from '../account';
import { tursoFailureMessage } from '../errors';
import { TURSO_API_BASE, tursoJson, type TursoFetch } from '../http';

export type TursoDetailOptions = {
  readonly fetch?: TursoFetch;
  readonly timeoutMs?: number;
};

type TursoDatabase = {
  readonly Name: string;
  readonly DbId?: string;
  readonly Hostname?: string;
  readonly group?: string;
  readonly primaryRegion?: string;
};

type TursoOrganization = { readonly name: string; readonly slug: string };

type TursoOrganizationUsage = {
  readonly organization?: { readonly usage?: Readonly<Record<string, unknown>> };
};

/**
 * One Turso database's detail.
 *
 * The database is located across the Account's organizations (honoring the
 * organization scope); its organization's usage is a second best-effort
 * section, so a refused usage keeps the database itself visible.
 */
@Injectable()
export class TursoDetailService {
  private readonly fetchImpl: TursoFetch;
  private readonly timeoutMs: number;

  constructor(options: TursoDetailOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async detail(document: TursoAccountDocument, id: string): Promise<TursoResourceDetail> {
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
    const scoped = organizations.filter(
      (organization) =>
        document.scope.organizationSlug === undefined ||
        organization.slug === document.scope.organizationSlug,
    );
    const sections: TursoDetailSection[] = [];
    let found: { organization: TursoOrganization; database: TursoDatabase } | undefined;
    let listFailure: unknown;
    for (const organization of scoped) {
      try {
        const { value } = await tursoJson<{ databases?: readonly TursoDatabase[] }>({
          ...base,
          url: `${TURSO_API_BASE}/v1/organizations/${encodeURIComponent(organization.slug)}/databases`,
          operation: 'Turso database list',
        });
        const database = (value.databases ?? []).find(
          (entry) =>
            (entry.DbId ?? entry.Name) === id &&
            (document.scope.group === undefined || entry.group === document.scope.group),
        );
        if (database !== undefined) {
          found = { organization, database };
          break;
        }
      } catch (error) {
        listFailure = error;
      }
    }
    if (found === undefined) {
      sections.push({
        label: 'Database',
        status: 'unavailable',
        data:
          listFailure === undefined
            ? `Database ${id} is not visible to this token.`
            : tursoFailureMessage(listFailure),
      });
    } else {
      sections.push({
        label: 'Database',
        status: 'available',
        data: {
          id: found.database.DbId ?? found.database.Name,
          name: found.database.Name,
          organization: found.organization.slug,
          hostname: found.database.Hostname,
          group: found.database.group,
          primaryRegion: found.database.primaryRegion,
        },
      });
      try {
        const { value } = await tursoJson<TursoOrganizationUsage>({
          ...base,
          url: `${TURSO_API_BASE}/v1/organizations/${encodeURIComponent(found.organization.slug)}/usage`,
          operation: 'Turso organization usage',
        });
        sections.push({
          label: 'Usage',
          status: 'available',
          data: value.organization?.usage ?? {},
        });
      } catch (error) {
        sections.push({ label: 'Usage', status: 'unavailable', data: tursoFailureMessage(error) });
      }
    }
    const name = found?.database.Name;
    return {
      id,
      kind: 'turso-database',
      ...(name === undefined ? {} : { name }),
      ...(found === undefined
        ? {}
        : {
            consoleUrl: `https://app.turso.tech/${encodeURIComponent(found.organization.slug)}/databases`,
          }),
      sections,
    };
  }
}
