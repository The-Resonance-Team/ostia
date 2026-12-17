import { Injectable } from '@nestjs/common';
import type {
  InventoryMetadata,
  NeonInventoryReport,
  NeonInventoryResource,
} from '@ostia/contracts';
import type { NeonAccountDocument } from '../account';
import { neonFailureMessage } from '../errors';
import { NEON_API_BASE, neonJson, type NeonFetch } from '../http';

export type NeonInventoryOptions = {
  readonly fetch?: NeonFetch;
  readonly timeoutMs?: number;
};

/** One project as `GET /projects` returns it. */
type NeonProject = {
  readonly id: string;
  readonly name?: string;
  readonly region_id?: string;
  readonly platform_id?: string;
  readonly pg_version?: number;
  readonly org_id?: string;
  readonly created_at?: string;
};

type NeonProjectsPage = {
  readonly projects?: readonly NeonProject[];
  readonly pagination?: { readonly cursor?: string };
};

/**
 * Neon project inventory for one Account.
 *
 * The list is cursor-paged with limit 400 and a repeat guard. A failure on the
 * first page is an error; a later page (or a repeated cursor) keeps what was
 * read and marks the report partial with a warning, never a silent truncation.
 * The optional scope filters by project or organization.
 */
@Injectable()
export class NeonInventoryService {
  private readonly fetchImpl: NeonFetch;
  private readonly timeoutMs: number;

  constructor(options: NeonInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(document: NeonAccountDocument): Promise<NeonInventoryReport> {
    const base = {
      fetchImpl: this.fetchImpl,
      apiKey: document.apiKey,
      timeoutMs: this.timeoutMs,
    };
    const resources: NeonInventoryResource[] = [];
    const resourceIds = new Set<string>();
    const warnings: string[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    let partial = false;
    do {
      const url = new URL(`${NEON_API_BASE}/projects`);
      url.searchParams.set('limit', '400');
      if (cursor !== undefined) url.searchParams.set('cursor', cursor);
      let page: NeonProjectsPage;
      try {
        ({ value: page } = await neonJson<NeonProjectsPage>({
          ...base,
          url: url.toString(),
          operation: 'Neon project list',
        }));
      } catch (error) {
        if (pages === 0) throw error;
        partial = true;
        warnings.push(`Neon stopped after ${pages} page(s): ${neonFailureMessage(error)}`);
        break;
      }
      pages += 1;
      for (const project of page.projects ?? []) {
        if (document.scope.projectId !== undefined && project.id !== document.scope.projectId)
          continue;
        if (
          document.scope.organizationId !== undefined &&
          project.org_id !== document.scope.organizationId
        )
          continue;
        // A cursor that repeats would otherwise duplicate a page's resources.
        if (resourceIds.has(project.id)) continue;
        resourceIds.add(project.id);
        resources.push({
          id: project.id,
          service: 'database',
          kind: 'neon-project',
          name: project.name ?? project.id,
          consoleUrl: `https://console.neon.tech/app/projects/${encodeURIComponent(project.id)}`,
          metadata: metadata({
            Region: project.region_id,
            Platform: project.platform_id,
            'Postgres version': project.pg_version,
            'Organization ID': project.org_id,
            Created: project.created_at,
          }),
        });
      }
      const next = page.pagination?.cursor || undefined;
      if (next === undefined) break;
      if (seen.has(next)) {
        partial = true;
        warnings.push('Neon repeated a cursor; the project list is incomplete.');
        break;
      }
      seen.add(next);
      cursor = next;
    } while (cursor !== undefined);
    return {
      account: document.account,
      services: [
        {
          service: 'database',
          state: partial ? 'partial' : 'ok',
          ...(partial && warnings[0] !== undefined ? { message: warnings[0] } : {}),
        },
      ],
      resources,
      partial,
      warnings,
      pages,
    };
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
