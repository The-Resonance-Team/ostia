import { Injectable } from '@nestjs/common';
import type {
  InventoryMetadata,
  VercelInventoryReport,
  VercelInventoryResource,
  VercelService,
  VercelServiceState,
} from '@ostia/contracts';
import type { VercelAccountDocument } from '../account';
import { vercelFailureMessage } from '../errors';
import { VERCEL_API_BASE, vercelJson, vercelScopeQuery, type VercelFetch } from '../http';

export type VercelInventoryOptions = {
  readonly fetch?: VercelFetch;
  readonly timeoutMs?: number;
};

/** One deployment as `GET /v7/deployments` returns it, trimmed to what is read. */
type VercelDeployment = {
  readonly uid: string;
  readonly name: string;
  readonly url?: string | null;
  readonly readyState?: string;
  readonly projectId?: string;
  readonly target?: string | null;
  readonly created?: number;
};

type VercelDeploymentsPage = {
  readonly deployments?: readonly VercelDeployment[];
  readonly pagination?: { readonly next?: number | null };
};

/** The page size the deployment list requests. */
const LIMIT = 100;

const SERVICES: readonly VercelService[] = ['deployments', 'notifications', 'observability'];

/** The Capabilities with no baseline adapter: configuration only, and said so. */
const CONFIG_ONLY: Readonly<Record<'notifications' | 'observability', string>> = {
  notifications:
    'Configuration only: the baseline has no Vercel notification adapter (Cloudflare, OCI ONS and Resend only).',
  observability: 'Configuration only: the baseline has no Vercel observability adapter.',
};

/**
 * Vercel inventory for one Account.
 *
 * Deployments page by `until` with a repeat guard. A failure on the first page
 * is an error; a later page (or a repeated cursor) keeps what was read and
 * marks the report partial with a warning, never a silent truncation. The
 * notifications and observability services are configuration-only and are
 * reported as such instead of being invented.
 */
@Injectable()
export class VercelInventoryService {
  private readonly fetchImpl: VercelFetch;
  private readonly timeoutMs: number;

  constructor(options: VercelInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: VercelAccountDocument,
    service?: VercelService,
  ): Promise<VercelInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const resources: VercelInventoryResource[] = [];
    const states: VercelServiceState[] = [];
    const warnings: string[] = [];
    let pages = 0;
    if (requested.includes('deployments')) {
      const read = await this.deployments(document);
      resources.push(...read.resources);
      warnings.push(...read.warnings);
      pages = read.pages;
      states.push({
        service: 'deployments',
        state: read.partial ? 'partial' : 'ok',
        ...(read.warnings[0] === undefined ? {} : { message: read.warnings[0] }),
      });
    }
    for (const name of ['notifications', 'observability'] as const) {
      if (!requested.includes(name)) continue;
      states.push({ service: name, state: 'config-only', message: CONFIG_ONLY[name] });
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

  private async deployments(document: VercelAccountDocument): Promise<{
    resources: VercelInventoryResource[];
    warnings: string[];
    pages: number;
    partial: boolean;
  }> {
    const resources: VercelInventoryResource[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    const seenCursors = new Set<number>();
    let until: number | undefined;
    let pages = 0;
    for (;;) {
      const url = new URL(`${VERCEL_API_BASE}/v7/deployments`);
      url.searchParams.set('limit', String(LIMIT));
      for (const [key, value] of Object.entries(vercelScopeQuery(document.scope)))
        url.searchParams.set(key, value);
      if (until !== undefined) url.searchParams.set('until', String(until));
      let page: VercelDeploymentsPage;
      try {
        ({ value: page } = await vercelJson<VercelDeploymentsPage>({
          fetchImpl: this.fetchImpl,
          token: document.token,
          url: url.toString(),
          operation: 'Vercel deployment list',
          timeoutMs: this.timeoutMs,
        }));
      } catch (error) {
        if (pages === 0) throw error;
        warnings.push(`Vercel stopped after ${pages} page(s): ${vercelFailureMessage(error)}`);
        return { resources, warnings, pages, partial: true };
      }
      pages += 1;
      for (const deployment of page.deployments ?? []) {
        if (seen.has(deployment.uid)) continue;
        seen.add(deployment.uid);
        resources.push(resource(deployment));
      }
      const next = page.pagination?.next;
      if (next === undefined || next === null || (page.deployments ?? []).length === 0) break;
      if (seenCursors.has(next)) {
        warnings.push('Vercel repeated a pagination cursor; the deployment list is incomplete.');
        return { resources, warnings, pages, partial: true };
      }
      seenCursors.add(next);
      until = next;
    }
    return { resources, warnings, pages, partial: false };
  }
}

function metadata(entries: Record<string, unknown>): Record<string, InventoryMetadata> {
  const result: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
    )
      result[key] = value as InventoryMetadata;
  }
  return result;
}

/** One deployment with only the projected inventory fields. */
function resource(deployment: VercelDeployment): VercelInventoryResource {
  return {
    id: deployment.uid,
    service: 'deployments',
    kind: 'vercel-deployment',
    name: deployment.name,
    ...(deployment.url ? { consoleUrl: `https://${deployment.url}` } : {}),
    metadata: metadata({
      Status: deployment.readyState,
      Environment: deployment.target,
      Hostname: deployment.url,
      'Project ID': deployment.projectId,
      Created: deployment.created,
    }),
  };
}
