import { Injectable } from '@nestjs/common';
import type { NeonDetailSection, NeonResourceDetail } from '@ostia/contracts';
import type { NeonAccountDocument } from '../account';
import { neonFailureMessage } from '../errors';
import { NEON_API_BASE, neonJson, type NeonFetch } from '../http';

export type NeonDetailOptions = {
  readonly fetch?: NeonFetch;
  readonly timeoutMs?: number;
};

type NeonProject = {
  readonly id: string;
  readonly name?: string;
  readonly region_id?: string;
  readonly platform_id?: string;
  readonly pg_version?: number;
  readonly org_id?: string;
  readonly created_at?: string;
};

type NeonBranch = {
  readonly id: string;
  readonly name?: string;
  readonly primary?: boolean;
  readonly created_at?: string;
};

/**
 * One Neon project's detail.
 *
 * Sections are best-effort: the project read and the branch list each fail
 * into an `unavailable` section with the reason, so one denied surface never
 * hides the other.
 */
@Injectable()
export class NeonDetailService {
  private readonly fetchImpl: NeonFetch;
  private readonly timeoutMs: number;

  constructor(options: NeonDetailOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async detail(document: NeonAccountDocument, id: string): Promise<NeonResourceDetail> {
    const base = {
      fetchImpl: this.fetchImpl,
      apiKey: document.apiKey,
      timeoutMs: this.timeoutMs,
    };
    const path = `${NEON_API_BASE}/projects/${encodeURIComponent(id)}`;
    const sections: NeonDetailSection[] = [];
    let name: string | undefined;
    try {
      const { value } = await neonJson<NeonProject>({
        ...base,
        url: path,
        operation: 'Neon project read',
      });
      name = value.name ?? value.id;
      sections.push({
        label: 'Project',
        status: 'available',
        data: {
          id: value.id,
          name: value.name,
          region: value.region_id,
          platform: value.platform_id,
          postgresVersion: value.pg_version,
          organizationId: value.org_id,
          createdAt: value.created_at,
        },
      });
    } catch (error) {
      sections.push({ label: 'Project', status: 'unavailable', data: neonFailureMessage(error) });
    }
    try {
      const { value } = await neonJson<{ branches?: readonly NeonBranch[] }>({
        ...base,
        url: `${path}/branches`,
        operation: 'Neon branch list',
      });
      sections.push({
        label: 'Branches',
        status: 'available',
        data: (value.branches ?? []).map((branch) => ({
          id: branch.id,
          name: branch.name ?? branch.id,
          primary: branch.primary ?? false,
          createdAt: branch.created_at,
        })),
      });
    } catch (error) {
      sections.push({ label: 'Branches', status: 'unavailable', data: neonFailureMessage(error) });
    }
    return {
      id,
      kind: 'neon-project',
      ...(name === undefined ? {} : { name }),
      consoleUrl: `https://console.neon.tech/app/projects/${encodeURIComponent(id)}`,
      sections,
    };
  }
}
