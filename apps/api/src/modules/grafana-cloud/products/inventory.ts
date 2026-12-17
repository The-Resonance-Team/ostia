import { Injectable } from '@nestjs/common';
import type {
  GrafanaCloudInventoryReport,
  GrafanaCloudInventoryResource,
  GrafanaCloudService,
  GrafanaCloudServiceState,
  InventoryMetadata,
} from '@ostia/contracts';
import type { GrafanaCloudAccountDocument } from '../account';
import { GRAFANA_CLOUD_API_BASE, grafanaCloudJson, type GrafanaCloudFetch } from '../http';

export type GrafanaCloudInventoryOptions = {
  readonly fetch?: GrafanaCloudFetch;
  readonly timeoutMs?: number;
};

/** One stack as `GET /orgs/{org}/instances` returns it. */
type GrafanaStack = {
  readonly id: number;
  readonly slug: string;
  readonly name?: string;
  readonly orgSlug?: string;
  readonly status?: string;
  readonly url?: string;
  readonly regionSlug?: string;
};

/** One page of `GET /orgs/{org}/instances`. */
type GrafanaStacksPage = {
  readonly items?: readonly GrafanaStack[];
  readonly total?: number;
  readonly page?: number;
  readonly pages?: number;
};

const SERVICES: readonly GrafanaCloudService[] = ['stacks'];

/**
 * Grafana Cloud stack inventory for one Account.
 *
 * The organization's stack list is one request: the endpoint pages internally
 * and rejects an explicit pageSize with 409, so no page parameter is sent. The
 * list is scoped to the Account's organization; a failed read is an error, not
 * an empty success.
 */
@Injectable()
export class GrafanaCloudInventoryService {
  private readonly fetchImpl: GrafanaCloudFetch;
  private readonly timeoutMs: number;

  constructor(options: GrafanaCloudInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: GrafanaCloudAccountDocument,
    service?: GrafanaCloudService,
  ): Promise<GrafanaCloudInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const resources: GrafanaCloudInventoryResource[] = [];
    const states: GrafanaCloudServiceState[] = [];
    const warnings: string[] = [];
    let pages = 0;
    if (requested.includes('stacks')) {
      const { value: page } = await grafanaCloudJson<GrafanaStacksPage>({
        fetchImpl: this.fetchImpl,
        token: document.token,
        url: `${GRAFANA_CLOUD_API_BASE}/orgs/${encodeURIComponent(document.scope.organization)}/instances`,
        operation: 'Grafana Cloud stack list',
        timeoutMs: this.timeoutMs,
      });
      pages = 1;
      for (const stack of page.items ?? [])
        resources.push(resource(stack, document.scope.organization));
      states.push({ service: 'stacks', state: 'ok' });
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
}

function metadata(entries: Record<string, unknown>): Record<string, InventoryMetadata> {
  const result: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}

/** One stack with only the projected inventory fields; its own URL is the link. */
function resource(stack: GrafanaStack, organization: string): GrafanaCloudInventoryResource {
  return {
    id: String(stack.id),
    service: 'stacks',
    kind: 'grafana-stack',
    name: stack.slug,
    ...(stack.url ? { consoleUrl: stack.url } : {}),
    metadata: metadata({
      Name: stack.name,
      Slug: stack.slug,
      Organization: stack.orgSlug ?? organization,
      Region: stack.regionSlug,
      Status: stack.status,
    }),
  };
}
