import { Injectable } from '@nestjs/common';
import type {
  AtlasInventoryReport,
  AtlasInventoryResource,
  AtlasProjectState,
  InventoryMetadata,
} from '@ostia/contracts';
import type { AtlasAccountDocument } from '../account';
import { atlasFailureMessage } from '../errors';
import {
  ATLAS_API_BASE,
  ATLAS_CLUSTERS_ACCEPT,
  ATLAS_GROUPS_ACCEPT,
  atlasJson,
  type AtlasFetch,
} from '../http';

export type AtlasInventoryOptions = {
  readonly fetch?: AtlasFetch;
  readonly timeoutMs?: number;
};

type AtlasGroup = { readonly id?: string; readonly name?: string };

type AtlasCluster = {
  readonly id?: string;
  readonly name: string;
  readonly clusterType?: string;
  readonly stateName?: string;
  readonly paused?: boolean;
  readonly groupId?: string;
};

type AtlasPage<T> = { readonly results?: readonly T[]; readonly totalCount?: number };

/**
 * Atlas cluster inventory for one Account, across its projects.
 *
 * Projects page with pageNum/itemsPerPage=500, and each project's clusters do
 * too. One project's denied cluster list keeps the projects that answered and
 * marks the report partial; a run where nothing answered is the error. The
 * optional scope keeps one project.
 */
@Injectable()
export class AtlasInventoryService {
  private readonly fetchImpl: AtlasFetch;
  private readonly timeoutMs: number;

  constructor(options: AtlasInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(document: AtlasAccountDocument): Promise<AtlasInventoryReport> {
    const groups = await this.page<AtlasGroup>(
      document,
      '/groups',
      ATLAS_GROUPS_ACCEPT,
      'Atlas project list',
    );
    const scoped = groups.items.filter(
      (group) => document.scope.projectId === undefined || group.id === document.scope.projectId,
    );
    const resources: AtlasInventoryResource[] = [];
    const projects: AtlasProjectState[] = [];
    const warnings: string[] = [];
    let answered = 0;
    let firstFailure: unknown;
    let pages = groups.pages;

    for (const group of scoped) {
      if (group.id === undefined) continue;
      try {
        const clusters = await this.page<AtlasCluster>(
          document,
          `/groups/${encodeURIComponent(group.id)}/clusters`,
          ATLAS_CLUSTERS_ACCEPT,
          'Atlas cluster list',
        );
        answered += 1;
        pages += clusters.pages;
        projects.push({
          id: group.id,
          ...(group.name === undefined ? {} : { name: group.name }),
          clusters: clusters.items.length,
          state: 'ok',
        });
        resources.push(
          ...clusters.items.map((cluster) => ({
            id: cluster.id ?? `${group.id}/${cluster.name}`,
            service: 'database' as const,
            kind: 'atlas-cluster',
            name: cluster.name,
            consoleUrl: `https://cloud.mongodb.com/v2/${encodeURIComponent(group.id!)}#/clusters`,
            metadata: metadata({
              Project: group.name,
              'Cluster type': cluster.clusterType,
              Status: cluster.stateName,
              Paused: cluster.paused,
            }),
          })),
        );
      } catch (error) {
        if (firstFailure === undefined) firstFailure = error;
        const message = atlasFailureMessage(error);
        projects.push({
          id: group.id,
          ...(group.name === undefined ? {} : { name: group.name }),
          clusters: 0,
          state: 'unavailable',
          message,
        });
        warnings.push(`Could not read Atlas project ${group.name ?? group.id}. ${message}`);
      }
    }

    if (answered === 0 && firstFailure !== undefined && scoped.length > 0) throw firstFailure;
    return {
      account: document.account,
      services: [
        {
          service: 'database',
          state: warnings.length > 0 ? 'partial' : 'ok',
          ...(warnings[0] === undefined ? {} : { message: warnings[0] }),
        },
      ],
      projects,
      resources,
      partial: warnings.length > 0,
      warnings,
      pages,
    };
  }

  /** Every result of one paged Atlas list endpoint, with the pages it read. */
  private async page<T>(
    document: AtlasAccountDocument,
    path: string,
    accept: string,
    operation: string,
  ): Promise<{ items: readonly T[]; pages: number }> {
    const items: T[] = [];
    let pages = 0;
    for (let pageNum = 1; ; pageNum += 1) {
      const url = new URL(`${ATLAS_API_BASE}${path}`);
      url.searchParams.set('pageNum', String(pageNum));
      url.searchParams.set('itemsPerPage', '500');
      const { value } = await atlasJson<AtlasPage<T>>({
        fetchImpl: this.fetchImpl,
        publicKey: document.publicKey,
        privateKey: document.privateKey,
        url: url.toString(),
        operation,
        accept,
        timeoutMs: this.timeoutMs,
      });
      pages += 1;
      const page = value.results ?? [];
      items.push(...page);
      const total = value.totalCount;
      if (page.length === 0) break;
      if (total !== undefined && items.length >= total) break;
      if (total === undefined && page.length < 500) break;
      if (pages >= 1000) throw new Error(`${operation} did not converge after ${pages} pages.`);
    }
    return { items, pages };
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
