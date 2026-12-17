import { Injectable } from '@nestjs/common';
import type {
  UpstashInventoryReport,
  UpstashInventoryResource,
  UpstashService,
  UpstashServiceState,
} from '@ostia/contracts';
import type { UpstashAccountDocument } from '../connection/account';
import {
  UPSTASH_API_BASE,
  listUpstashDatabases,
  upstashManagementJson,
  type UpstashFetch,
} from '../connection/http';
import { UpstashApiError } from '../connection/errors';

export type UpstashInventoryOptions = {
  readonly fetch?: UpstashFetch;
  readonly timeoutMs?: number;
};

/**
 * Redis, QStash and Vector inventory for one Account.
 *
 * The three products are read independently: a denied Vector list keeps the
 * Redis databases and is reported as an unavailable service, never as an
 * empty success. The Developer API list endpoints report no usage, so the
 * allowance comes from the bandwidth collector instead.
 */
@Injectable()
export class UpstashInventoryService {
  private readonly fetchImpl: UpstashFetch;
  private readonly timeoutMs: number;

  constructor(options: UpstashInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(document: UpstashAccountDocument): Promise<UpstashInventoryReport> {
    const base = {
      fetchImpl: this.fetchImpl,
      email: document.management.email,
      apiKey: document.management.apiKey,
      timeoutMs: this.timeoutMs,
    };
    // A 200 whose body is not a list is a malformed answer for that product,
    // not a reason to sink the other products' inventory.
    const managementRows = async (service: UpstashService, url: string, operation: string) => {
      const { value } = await upstashManagementJson<unknown>({ ...base, url, operation, service });
      if (!Array.isArray(value))
        throw new UpstashApiError('malformed', `${operation} returned no list`, { service });
      return value as readonly Record<string, unknown>[];
    };
    const reads = await Promise.allSettled([
      listUpstashDatabases(base),
      managementRows('qstash', `${UPSTASH_API_BASE}/qstash/users`, 'Upstash QStash user list'),
      managementRows('vector', `${UPSTASH_API_BASE}/vector/index`, 'Upstash Vector index list'),
    ]);
    const services: UpstashService[] = ['redis', 'qstash', 'vector'];
    const resources: UpstashInventoryResource[] = [];
    const states: UpstashServiceState[] = [];
    const warnings: string[] = [];
    for (const [index, outcome] of reads.entries()) {
      const service = services[index]!;
      if (outcome.status === 'rejected') {
        const error = outcome.reason;
        const message =
          error instanceof UpstashApiError
            ? error.message
            : error instanceof Error
              ? error.message
              : String(error);
        states.push({ service, state: 'unavailable', message });
        warnings.push(`Could not read Upstash ${service}. ${message}`);
        continue;
      }
      states.push({ service, state: 'ok' });
      resources.push(...rowsOf(service, outcome.value, document));
    }
    return {
      account: document.account,
      services: states,
      resources,
      partial: states.some(({ state }) => state === 'unavailable'),
      warnings,
    };
  }
}

function rowsOf(
  service: UpstashService,
  rows: readonly unknown[],
  document: UpstashAccountDocument,
): UpstashInventoryResource[] {
  const records = rows.filter(
    (row): row is Record<string, unknown> => typeof row === 'object' && row !== null,
  );
  if (service === 'redis') {
    return records.flatMap((row) => {
      const id = typeof row.database_id === 'string' ? row.database_id : undefined;
      if (id === undefined) return [];
      // Scope narrows the Redis view to the selected database or region.
      if (document.scope.databaseId !== undefined && document.scope.databaseId !== id) return [];
      // A region scope keeps only a database proven to be in that region; an
      // unknown region is not proof (the bandwidth read filters the same way).
      if (document.scope.region !== undefined && row.region !== document.scope.region) return [];
      return [
        {
          id,
          service,
          kind: 'redis-database',
          name: typeof row.database_name === 'string' ? row.database_name : id,
          metadata: metadata({
            Region: row.region,
            Status: row.state,
            Type: row.type ?? row.database_type,
            Hostname: row.endpoint,
            'Primary region': row.primary_region,
          }),
        },
      ];
    });
  }
  if (service === 'qstash') {
    return records.flatMap((row) => {
      const id = typeof row.id === 'string' ? row.id : undefined;
      if (id === undefined) return [];
      return [
        {
          id,
          service,
          kind: 'qstash-user',
          name: typeof row.customer_id === 'string' ? row.customer_id : id,
          metadata: metadata({
            Status: row.state,
            Active: row.active,
            Type: row.type,
            Region: row.region,
          }),
        },
      ];
    });
  }
  return records.flatMap((row) => {
    const id = typeof row.id === 'string' ? row.id : undefined;
    if (id === undefined) return [];
    return [
      {
        id,
        service,
        kind: 'upstash-vector-index',
        name: typeof row.name === 'string' ? row.name : id,
        metadata: metadata({
          Endpoint: row.endpoint,
          Region: row.region,
          Similarity: row.similarity_function,
          Dimensions: row.dimension_count,
          Type: row.type,
        }),
      },
    ];
  });
}

function metadata(entries: Record<string, unknown>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
