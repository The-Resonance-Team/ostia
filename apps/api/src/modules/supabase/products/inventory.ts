import { Injectable } from '@nestjs/common';
import type {
  InventoryMetadata,
  SupabaseInventoryReport,
  SupabaseInventoryResource,
  SupabaseService,
  SupabaseServiceState,
} from '@ostia/contracts';
import type { SupabaseAccountDocument } from '../account';
import { SupabaseApiError, supabaseFailureMessage } from '../errors';
import { SUPABASE_API_BASE, supabaseJson, type SupabaseFetch } from '../http';

export type SupabaseInventoryOptions = {
  readonly fetch?: SupabaseFetch;
  readonly timeoutMs?: number;
};

type SupabaseProject = {
  readonly id: string;
  readonly ref?: string;
  readonly name?: string;
  readonly region?: string;
  readonly organization_slug?: string;
  readonly status?: string;
  readonly created_at?: string;
};

type StorageBucket = {
  readonly id: string;
  readonly name: string;
  readonly public?: boolean;
  readonly created_at?: string;
  readonly updated_at?: string;
};

type EdgeFunction = {
  readonly id: string;
  readonly slug: string;
  readonly name?: string;
  readonly status?: string;
  readonly version?: number;
  readonly created_at?: number;
  readonly updated_at?: number;
};

/**
 * Supabase inventory for one Account: the project list, then the scoped
 * project's storage buckets and edge functions.
 *
 * The project list is required; each project-scoped surface is read
 * independently, so a denied storage key keeps the functions and is reported
 * as an unavailable service with a warning, never as an empty success.
 */
@Injectable()
export class SupabaseInventoryService {
  private readonly fetchImpl: SupabaseFetch;
  private readonly timeoutMs: number;

  constructor(options: SupabaseInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(document: SupabaseAccountDocument): Promise<SupabaseInventoryReport> {
    const base = {
      fetchImpl: this.fetchImpl,
      accessToken: document.accessToken,
      timeoutMs: this.timeoutMs,
    };
    const ref = document.scope.projectRef;
    const { value: projects } = await supabaseJson<readonly SupabaseProject[]>({
      ...base,
      url: `${SUPABASE_API_BASE}/projects`,
      operation: 'Supabase project list',
      surface: 'database',
    });
    const scoped = projects.filter(
      (project) =>
        document.scope.organizationSlug === undefined ||
        project.organization_slug === document.scope.organizationSlug,
    );
    const project = scoped.find((entry) => (entry.ref ?? entry.id) === ref);
    if (project === undefined)
      throw new SupabaseApiError(
        'forbidden',
        `The configured Supabase project ${ref} is not visible to this token.`,
        { status: 403, surface: 'database' },
      );

    const resources: SupabaseInventoryResource[] = [
      {
        id: ref,
        service: 'database',
        kind: 'supabase-project',
        name: project.name ?? ref,
        consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(ref)}`,
        metadata: metadata({
          Region: project.region,
          Status: project.status,
          Organization: project.organization_slug,
          Created: project.created_at,
        }),
      },
    ];
    const services: SupabaseServiceState[] = [{ service: 'database', state: 'ok' }];
    const warnings: string[] = [];

    const read = async (
      service: SupabaseService,
      path: string,
      operation: string,
    ): Promise<readonly unknown[]> => {
      try {
        const { value } = await supabaseJson<readonly unknown[]>({
          ...base,
          url: `${SUPABASE_API_BASE}/projects/${encodeURIComponent(ref)}${path}`,
          operation,
          surface: service,
        });
        if (!Array.isArray(value))
          throw new SupabaseApiError('malformed', `${operation} returned no list`, {
            surface: service,
          });
        services.push({ service, state: 'ok' });
        return value;
      } catch (error) {
        const message = supabaseFailureMessage(error);
        services.push({ service, state: 'unavailable', message });
        warnings.push(`Could not read Supabase ${service}. ${message}`);
        return [];
      }
    };

    const buckets = await read('storage', '/storage/buckets', 'Supabase storage bucket list');
    resources.push(
      ...(buckets as readonly StorageBucket[]).flatMap((bucket) =>
        typeof bucket.id !== 'string'
          ? []
          : [
              {
                id: bucket.id,
                service: 'storage' as const,
                kind: 'storage-bucket',
                name: typeof bucket.name === 'string' ? bucket.name : bucket.id,
                consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(ref)}/storage/buckets/${encodeURIComponent(bucket.id)}`,
                metadata: metadata({
                  Public: bucket.public,
                  Created: bucket.created_at,
                  Updated: bucket.updated_at,
                }),
              },
            ],
      ),
    );

    const functions = await read('compute', '/functions', 'Supabase edge function list');
    resources.push(
      ...(functions as readonly EdgeFunction[]).flatMap((fn) =>
        typeof fn.id !== 'string'
          ? []
          : [
              {
                id: fn.id,
                service: 'compute' as const,
                kind: 'edge-function',
                name: typeof fn.slug === 'string' ? fn.slug : fn.id,
                consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(ref)}/functions`,
                metadata: metadata({
                  Name: fn.name,
                  Slug: fn.slug,
                  Status: fn.status,
                  Version: fn.version,
                  Created: fn.created_at,
                  Updated: fn.updated_at,
                }),
              },
            ],
      ),
    );

    return {
      account: document.account,
      services,
      resources,
      partial: services.some(({ state }) => state === 'unavailable'),
      warnings,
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
