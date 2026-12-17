import { Injectable } from '@nestjs/common';
import type {
  InventoryMetadata,
  SentryInventoryReport,
  SentryInventoryResource,
  SentryService,
  SentryServiceState,
} from '@ostia/contracts';
import type { SentryAccountDocument } from '../account';
import { sentryFailureMessage } from '../errors';
import { SENTRY_API_BASE, nextPageUrl, sentryJson, type SentryFetch } from '../http';

export type SentryInventoryOptions = {
  readonly fetch?: SentryFetch;
  readonly timeoutMs?: number;
};

/** One organization as `GET /organizations/` returns it. */
type SentryOrganization = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
};

/** One project as `GET /organizations/{org}/projects/` returns it. */
type SentryProject = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
  readonly platform?: string;
  readonly status?: string;
  readonly links?: { readonly projectUrl?: string };
};

const SERVICES: readonly SentryService[] = ['projects'];

/**
 * Sentry project inventory for one Account.
 *
 * Organizations and each organization's projects follow the Link header
 * (`rel="next"` until `results="false"`) with a repeat guard. A failed
 * organization keeps the others and marks the report partial; nothing
 * succeeding is an error instead of an empty success. The optional scope
 * narrows the organizations read.
 */
@Injectable()
export class SentryInventoryService {
  private readonly fetchImpl: SentryFetch;
  private readonly timeoutMs: number;

  constructor(options: SentryInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: SentryAccountDocument,
    service?: SentryService,
  ): Promise<SentryInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const resources: SentryInventoryResource[] = [];
    const states: SentryServiceState[] = [];
    const warnings: string[] = [];
    let pages = 0;
    if (requested.includes('projects')) {
      const read = await this.projects(document);
      resources.push(...read.resources);
      warnings.push(...read.warnings);
      pages = read.pages;
      states.push({
        service: 'projects',
        state: read.partial ? 'partial' : 'ok',
        ...(read.warnings[0] === undefined ? {} : { message: read.warnings[0] }),
      });
    }
    return {
      account: document.account,
      services: states,
      resources,
      partial: warnings.length > 0,
      warnings,
      pages,
    };
  }

  private async projects(document: SentryAccountDocument): Promise<{
    resources: SentryInventoryResource[];
    warnings: string[];
    pages: number;
    partial: boolean;
  }> {
    const organizations = await this.list<SentryOrganization>(
      `${SENTRY_API_BASE}/organizations/?per_page=100`,
      'Sentry organization list',
      document.token,
    );
    const resources: SentryInventoryResource[] = [];
    const warnings: string[] = [];
    let pages = organizations.pages;
    if (organizations.repeated)
      warnings.push('Sentry repeated a Link cursor; the organization list is incomplete.');
    const seen = new Set<string>();
    let succeeded = 0;
    const failures: unknown[] = [];
    for (const organization of organizations.items) {
      if (
        document.scope.organization !== undefined &&
        organization.slug !== document.scope.organization
      )
        continue;
      try {
        const read = await this.list<SentryProject>(
          `${SENTRY_API_BASE}/organizations/${encodeURIComponent(organization.slug)}/projects/?per_page=100`,
          'Sentry project list',
          document.token,
        );
        pages += read.pages;
        if (read.repeated)
          warnings.push(
            `Sentry repeated a Link cursor for ${organization.slug}; its project list is incomplete.`,
          );
        for (const project of read.items) {
          if (seen.has(project.id)) continue;
          seen.add(project.id);
          resources.push({
            id: project.id,
            service: 'projects',
            kind: 'sentry-project',
            name: project.slug,
            ...(project.links?.projectUrl ? { consoleUrl: project.links.projectUrl } : {}),
            metadata: metadata({
              Organization: organization.slug,
              Name: project.name,
              Slug: project.slug,
              Platform: project.platform,
              Status: project.status,
            }),
          });
        }
        succeeded += 1;
      } catch (error) {
        failures.push(error);
        warnings.push(
          `Sentry did not return the projects of ${organization.slug}: ${sentryFailureMessage(error)}`,
        );
      }
    }
    if (succeeded === 0 && failures.length > 0) throw failures[0];
    return { resources, warnings, pages, partial: warnings.length > 0 };
  }

  /** One Sentry list endpoint, following the Link header with a repeat guard. */
  private async list<T>(
    url: string,
    operation: string,
    token: string,
  ): Promise<{ items: T[]; pages: number; repeated: boolean }> {
    const items: T[] = [];
    const seen = new Set<string>();
    let pages = 0;
    let next: string | undefined = url;
    while (next !== undefined) {
      if (seen.has(next)) return { items, pages, repeated: true };
      seen.add(next);
      const { value, response } = await sentryJson<readonly T[]>({
        fetchImpl: this.fetchImpl,
        token,
        url: next,
        operation,
        timeoutMs: this.timeoutMs,
      });
      pages += 1;
      items.push(...value);
      next = nextPageUrl(response.headers.get('link'));
    }
    return { items, pages, repeated: false };
  }
}

function metadata(entries: Record<string, unknown>): Record<string, InventoryMetadata> {
  const result: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
