import { Injectable } from '@nestjs/common';
import type { AtlasDetailSection, AtlasResourceDetail } from '@ostia/contracts';
import type { AtlasAccountDocument } from '../account';
import { atlasFailureMessage } from '../errors';
import {
  ATLAS_API_BASE,
  ATLAS_CLUSTERS_ACCEPT,
  ATLAS_GROUPS_ACCEPT,
  atlasJson,
  type AtlasFetch,
} from '../http';

export type AtlasDetailOptions = {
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
  readonly mongoDBMajorVersion?: string;
};

type AtlasPage<T> = { readonly results?: readonly T[]; readonly totalCount?: number };

/**
 * One Atlas cluster's detail.
 *
 * The project list is read first; the cluster is then looked up project by
 * project (honoring the optional scope). A project read that fails becomes an
 * unavailable Project section, never a hidden cluster.
 */
@Injectable()
export class AtlasDetailService {
  private readonly fetchImpl: AtlasFetch;
  private readonly timeoutMs: number;

  constructor(options: AtlasDetailOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async detail(document: AtlasAccountDocument, id: string): Promise<AtlasResourceDetail> {
    const base = {
      fetchImpl: this.fetchImpl,
      publicKey: document.publicKey,
      privateKey: document.privateKey,
      timeoutMs: this.timeoutMs,
    };
    const sections: AtlasDetailSection[] = [];
    let group: AtlasGroup | undefined;
    let cluster: AtlasCluster | undefined;
    let failure: unknown;
    let visibleProjects = 0;
    try {
      const { value } = await atlasJson<AtlasPage<AtlasGroup>>({
        ...base,
        url: `${ATLAS_API_BASE}/groups?pageNum=1&itemsPerPage=500`,
        operation: 'Atlas project list',
        accept: ATLAS_GROUPS_ACCEPT,
      });
      const groups = (value.results ?? []).filter(
        (entry) => document.scope.projectId === undefined || entry.id === document.scope.projectId,
      );
      visibleProjects = groups.length;
      for (const entry of groups) {
        if (entry.id === undefined) continue;
        try {
          const { value: page } = await atlasJson<AtlasPage<AtlasCluster>>({
            ...base,
            url: `${ATLAS_API_BASE}/groups/${encodeURIComponent(entry.id)}/clusters?pageNum=1&itemsPerPage=500`,
            operation: 'Atlas cluster list',
            accept: ATLAS_CLUSTERS_ACCEPT,
          });
          const found = (page.results ?? []).find(
            (candidate) => (candidate.id ?? `${entry.id}/${candidate.name}`) === id,
          );
          if (found !== undefined) {
            group = entry;
            cluster = found;
            break;
          }
        } catch (error) {
          failure = error;
        }
      }
    } catch (error) {
      failure = error;
    }

    if (group !== undefined)
      sections.push({
        label: 'Project',
        status: 'available',
        data: { id: group.id, name: group.name },
      });
    else
      sections.push({
        label: 'Project',
        status: 'unavailable',
        data:
          failure !== undefined
            ? atlasFailureMessage(failure)
            : visibleProjects === 0
              ? 'No project is visible to this key.'
              : `Cluster ${id} was not found in ${visibleProjects} visible project(s).`,
      });

    if (cluster === undefined)
      sections.push({
        label: 'Cluster',
        status: 'unavailable',
        data: `Cluster ${id} is not visible to this key.`,
      });
    else
      sections.push({
        label: 'Cluster',
        status: 'available',
        data: {
          id: cluster.id ?? id,
          name: cluster.name,
          clusterType: cluster.clusterType,
          stateName: cluster.stateName,
          paused: cluster.paused,
          mongoDBMajorVersion: cluster.mongoDBMajorVersion,
        },
      });

    const projectId = group?.id;
    return {
      id,
      kind: 'atlas-cluster',
      ...(cluster === undefined ? {} : { name: cluster.name }),
      ...(projectId === undefined
        ? {}
        : {
            consoleUrl: `https://cloud.mongodb.com/v2/${encodeURIComponent(projectId)}#/clusters`,
          }),
      sections,
    };
  }
}
