import { Injectable } from '@nestjs/common';
import type { AzureInventoryReport, AzureInventoryResource, AzureService } from '@ostia/contracts';
import type { AzureAccountDocument } from '../account';
import { azureFailureMessage } from '../errors';
import {
  AZURE_MANAGEMENT,
  azureAccessToken,
  azureResourceJson,
  readAzureNextLink,
  type AzureFetch,
} from '../http';

export type AzureInventoryOptions = {
  readonly fetch?: AzureFetch;
  readonly timeoutMs?: number;
};

/** The ARM api-version the baseline resource list used. */
export const AZURE_ARM_API_VERSION = '2021-04-01';

type ArmResource = {
  readonly id: string;
  readonly name?: string;
  readonly type?: string;
  readonly location?: string;
  readonly kind?: string;
  readonly managedBy?: string;
  readonly createdTime?: string;
  readonly changedTime?: string;
  readonly provisioningState?: string;
  readonly sku?: {
    readonly name?: string;
    readonly tier?: string;
    readonly size?: string;
    readonly capacity?: number;
  };
  readonly tags?: Readonly<Record<string, string>>;
};

type ArmPage = { readonly value?: readonly ArmResource[]; readonly nextLink?: string };

const SERVICES: readonly AzureService[] = ['compute', 'ai'];

/** Whether one ARM resource type belongs to a capability group. */
export function belongsTo(capability: AzureService, resource: ArmResource): boolean {
  const type = resource.type?.toLowerCase() ?? '';
  return capability === 'compute'
    ? [
        'microsoft.web/sites',
        'microsoft.web/serverfarms',
        'microsoft.compute/virtualmachines',
        'microsoft.app/containerapps',
      ].includes(type)
    : [
        'microsoft.cognitiveservices/accounts',
        'microsoft.machinelearningservices/workspaces',
      ].includes(type);
}

/**
 * Azure inventory for one Account.
 *
 * One subscription-wide ARM resource list serves both capability groups; the
 * list is filtered into them. nextLink must stay on the subscription resource
 * list (or it is refused), a repeated link ends the loop, and a continuation
 * page that fails keeps the resources read so far as partial. The first page
 * failing is an error, never an empty success.
 */
@Injectable()
export class AzureInventoryService {
  private readonly fetchImpl: AzureFetch;
  private readonly timeoutMs: number;

  constructor(options: AzureInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: AzureAccountDocument,
    service?: AzureService,
  ): Promise<AzureInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const token = await azureAccessToken({
      fetchImpl: this.fetchImpl,
      tenantId: document.scope.tenantId,
      clientId: document.clientId,
      clientSecret: document.clientSecret,
      timeoutMs: this.timeoutMs,
    });
    const listUrl = new URL(
      `/subscriptions/${encodeURIComponent(document.scope.subscriptionId)}/resources`,
      AZURE_MANAGEMENT,
    );
    listUrl.searchParams.set('api-version', AZURE_ARM_API_VERSION);
    listUrl.searchParams.set('$expand', 'createdTime,changedTime,provisioningState');
    const resources: AzureInventoryResource[] = [];
    const warnings: string[] = [];
    const visited = new Set<string>();
    let pages = 0;
    let partial = false;
    let next: URL | undefined = listUrl;
    while (next !== undefined && !visited.has(next.href)) {
      visited.add(next.href);
      let page: ArmPage;
      try {
        page = await azureResourceJson<ArmPage>({
          fetchImpl: this.fetchImpl,
          token,
          url: next.href,
          operation: 'Azure resource inventory',
          timeoutMs: this.timeoutMs,
        });
      } catch (error) {
        if (pages === 0) throw error;
        partial = true;
        warnings.push(`Azure stopped after ${pages} page(s): ${azureFailureMessage(error)}`);
        break;
      }
      pages += 1;
      for (const asset of page.value ?? []) {
        const matched = requested.find((name) => belongsTo(name, asset));
        if (matched !== undefined) resources.push(resource(matched, asset));
      }
      if (page.nextLink === undefined) break;
      // A continuation outside the subscription list is refused, never followed.
      next = readAzureNextLink(listUrl, page.nextLink);
      if (visited.has(next.href)) {
        partial = true;
        warnings.push('Azure repeated a nextLink; the resource list is incomplete.');
        break;
      }
    }
    return {
      account: document.account,
      services: requested.map((name) => ({
        service: name,
        state: partial ? 'partial' : 'ok',
        ...(partial && warnings[0] !== undefined ? { message: warnings[0] } : {}),
      })),
      resources,
      partial,
      warnings,
      pages,
    };
  }
}

function resource(service: AzureService, asset: ArmResource): AzureInventoryResource {
  return {
    id: asset.id,
    service,
    kind: asset.type?.split('/').at(-1)?.toLowerCase() ?? 'azure-resource',
    name: asset.name ?? asset.id,
    consoleUrl: `https://portal.azure.com/#resource${asset.id}/overview`,
    metadata: metadata({
      'Resource type': asset.type,
      Kind: asset.kind,
      Location: asset.location,
      Status: asset.provisioningState,
      Created: asset.createdTime,
      Updated: asset.changedTime,
      'Managed by': asset.managedBy,
      SKU: asset.sku?.name,
      Tier: asset.sku?.tier,
      Size: asset.sku?.size,
      Capacity: asset.sku?.capacity,
      'Tag names': asset.tags ? Object.keys(asset.tags) : undefined,
    }),
  };
}

function metadata(
  entries: Record<string, unknown>,
): Record<string, string | number | boolean | string[]> {
  const result: Record<string, string | number | boolean | string[]> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value) && value.every((entry) => typeof entry === 'string'))
      result[key] = value as string[];
    else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
