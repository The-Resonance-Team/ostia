import type { AccountName } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult } from '../http';
import { inventoryMetadata } from '../inventory-metadata';
import type { CloudInventoryOptions } from './types';

type ArmResource = {
  id: string;
  name?: string;
  type?: string;
  location?: string;
  kind?: string;
  managedBy?: string;
  createdTime?: string;
  changedTime?: string;
  provisioningState?: string;
  sku?: { name?: string; tier?: string; size?: string; capacity?: number };
  tags?: Record<string, string>;
};
type ArmPage = { value: ArmResource[]; nextLink?: string };
const management = 'https://management.azure.com';

function belongsTo(capability: 'compute' | 'ai', resource: ArmResource) {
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

export class AzureInventory implements CapabilityAdapter {
  readonly provider = 'azure';

  constructor(
    readonly capability: 'compute' | 'ai',
    private readonly options: CloudInventoryOptions,
  ) {}

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { azureTenantId, azureClientId, azureClientSecret, azureSubscriptionId } =
      requireCredentials(
        this.options.credentials.get(this.capability, account),
        this.provider,
        this.capability,
        ['azureTenantId', 'azureClientId', 'azureClientSecret', 'azureSubscriptionId'],
      );
    const request = this.options.fetch ?? fetch;
    const auth = await request(
      `https://login.microsoftonline.com/${encodeURIComponent(azureTenantId)}/oauth2/token`,
      {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: azureClientId,
          client_secret: azureClientSecret,
          resource: management + '/',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      },
    );
    // The OAuth error body should never become an operator-facing inventory error.
    if (!auth.ok) throw new Error(`Azure service principal authentication failed (${auth.status})`);
    const { access_token: token } = await jsonResult<{ access_token?: string }>(
      auth,
      'Azure authorization',
    );
    if (!token) throw new Error('Azure did not return an access token');
    const path = `/subscriptions/${encodeURIComponent(azureSubscriptionId)}/resources`;
    const url = new URL(path, management);
    url.searchParams.set('api-version', '2021-04-01');
    url.searchParams.set('$expand', 'createdTime,changedTime,provisioningState');
    const resources: InventoryResource[] = [];
    const visited = new Set<string>();
    for (let next: URL | undefined = url; next && !visited.has(next.href);) {
      if (
        next.origin !== management ||
        next.pathname.toLowerCase() !== path.toLowerCase() ||
        next.username ||
        next.password
      )
        throw new Error('Azure returned a continuation outside the subscription resource list');
      visited.add(next.href);
      const response = await request(next.href, {
        headers: { authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const page: ArmPage = await jsonResult<ArmPage>(response, 'Azure resource inventory');
      resources.push(
        ...page.value
          .filter((asset) => belongsTo(this.capability, asset))
          .map((asset) => ({
            id: asset.id,
            name: asset.name,
            kind: asset.type?.split('/').at(-1)?.toLowerCase() ?? 'azure-resource',
            consoleUrl: `https://portal.azure.com/#resource${asset.id}/overview`,
            ...inventoryMetadata({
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
          })),
      );
      next = page.nextLink ? new URL(page.nextLink, next) : undefined;
    }
    return { resources, headroom: 'unknown' };
  }
}
