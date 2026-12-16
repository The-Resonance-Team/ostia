import { cloudflareAuth } from '../../credentials/cloudflare-auth';
import type { AccountName } from '../../credentials/credentials';
import type { CapabilityAdapter, InventoryReport } from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { cloudflarePage } from '../http';
import { inventoryMetadata } from '../inventory-metadata';
import { CLOUDFLARE_API_BASE } from '../storage/cloudflare-r2.adapter';
import type { SearchAdapterOptions } from './index';

type VectorizeIndex = {
  name?: string;
  description?: string;
  created_on?: string;
  modified_on?: string;
  config?: { dimensions?: number; metric?: string; preset?: string };
};

export class CloudflareVectorizeAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare';
  readonly capability = 'search';

  constructor(private readonly options: SearchAdapterOptions) {}

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.options.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareAccountId', 'cloudflareApiToken'],
    );
    const { result } = await cloudflarePage<VectorizeIndex[]>(
      this.options.fetch ?? fetch,
      `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(cloudflareAccountId)}/vectorize/v2/indexes`,
      cloudflareAuth(credentials),
      'Cloudflare Vectorize indexes',
    );
    return {
      resources: result.flatMap((index) =>
        index.name
          ? [
              {
                id: index.name,
                name: index.name,
                kind: 'vectorize-index',
                ...inventoryMetadata({
                  Description: index.description,
                  Created: index.created_on,
                  Updated: index.modified_on,
                  Dimensions: index.config?.dimensions,
                  Metric: index.config?.metric,
                  Preset: index.config?.preset,
                }),
              },
            ]
          : [],
      ),
      headroom: 'unknown',
    };
  }
}
