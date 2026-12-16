import type { AccountName } from '../../credentials/credentials';
import type { CapabilityAdapter, InventoryReport } from '../../providers/capability-adapter';
import { basicAuth } from '../cache/http';
import { UPSTASH_API_BASE } from '../cache/upstash-client';
import { requireCredentials } from '../credentials';
import { jsonResult } from '../http';
import { inventoryMetadata } from '../inventory-metadata';
import type { SearchAdapterOptions } from './index';

type VectorIndex = {
  id: string;
  name: string;
  endpoint?: string;
  region?: string;
  creation_time?: number;
  similarity_function?: string;
  dimension_count?: number;
  embedding_model?: string;
  sparse_embedding_model?: string;
  index_type?: string;
  type?: string;
  max_vector_count?: number;
  max_daily_updates?: number;
  max_daily_queries?: number;
  max_monthly_bandwidth?: number;
  max_total_metadata_size?: number;
  max_writes_per_second?: number;
  max_query_per_second?: number;
  max_reads_per_request?: number;
  max_writes_per_request?: number;
};

export class UpstashVectorAdapter implements CapabilityAdapter {
  readonly provider = 'upstash';
  readonly capability = 'search';

  constructor(private readonly options: SearchAdapterOptions) {}

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { upstashEmail, upstashApiKey } = requireCredentials(
      this.options.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['upstashEmail', 'upstashApiKey'],
    );
    const response = await (this.options.fetch ?? fetch)(`${UPSTASH_API_BASE}/vector/index`, {
      headers: { authorization: basicAuth(upstashEmail, upstashApiKey) },
    });
    const indexes = await jsonResult<VectorIndex[]>(response, 'Upstash Vector index list');
    return {
      resources: indexes.map((index) => ({
        id: index.id,
        name: index.name,
        kind: 'upstash-vector-index',
        ...inventoryMetadata({
          Endpoint: index.endpoint,
          Region: index.region,
          Created: index.creation_time,
          Similarity: index.similarity_function,
          Dimensions: index.dimension_count,
          'Embedding model': index.embedding_model,
          'Sparse embedding model': index.sparse_embedding_model,
          'Index type': index.index_type,
          Type: index.type,
          'Maximum vectors': index.max_vector_count,
          'Daily update limit': index.max_daily_updates,
          'Daily query limit': index.max_daily_queries,
          'Monthly bandwidth limit': index.max_monthly_bandwidth,
          'Metadata limit (bytes)': index.max_total_metadata_size,
          'Writes per second': index.max_writes_per_second,
          'Queries per second': index.max_query_per_second,
          'Reads per request': index.max_reads_per_request,
          'Writes per request': index.max_writes_per_request,
        }),
      })),
      headroom: 'unknown',
    };
  }
}
