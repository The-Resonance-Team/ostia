import { Injectable } from '@nestjs/common';
import type { SupabaseDetailSection, SupabaseResourceDetail } from '@ostia/contracts';
import type { SupabaseAccountDocument } from '../account';
import { supabaseFailureMessage } from '../errors';
import { SUPABASE_API_BASE, supabaseJson, type SupabaseFetch } from '../http';

export type SupabaseDetailOptions = {
  readonly fetch?: SupabaseFetch;
  readonly timeoutMs?: number;
};

type SupabaseProject = {
  readonly id: string;
  readonly ref?: string;
  readonly name?: string;
  readonly [key: string]: unknown;
};

/**
 * One Supabase project's detail: the project, its storage buckets and its
 * edge functions.
 *
 * The project reference is the id; sections are best-effort, so one denied
 * surface is an unavailable section with its reason, never a hidden project.
 */
@Injectable()
export class SupabaseDetailService {
  private readonly fetchImpl: SupabaseFetch;
  private readonly timeoutMs: number;

  constructor(options: SupabaseDetailOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async detail(document: SupabaseAccountDocument, id: string): Promise<SupabaseResourceDetail> {
    const ref = document.scope.projectRef;
    const base = {
      fetchImpl: this.fetchImpl,
      accessToken: document.accessToken,
      timeoutMs: this.timeoutMs,
    };
    const sections: SupabaseDetailSection[] = [];
    let name: string | undefined;
    if (id !== ref)
      sections.push({
        label: 'Project',
        status: 'unavailable',
        data: `Project ${id} is not the Account's project ${ref}.`,
      });
    else {
      try {
        const { value } = await supabaseJson<readonly SupabaseProject[]>({
          ...base,
          url: `${SUPABASE_API_BASE}/projects`,
          operation: 'Supabase project list',
          surface: 'database',
        });
        const project = value.find((entry) => (entry.ref ?? entry.id) === ref);
        if (project === undefined)
          sections.push({
            label: 'Project',
            status: 'unavailable',
            data: `Project ${ref} is not visible to this token.`,
          });
        else {
          name = project.name ?? ref;
          sections.push({
            label: 'Project',
            status: 'available',
            data: {
              id: project.id,
              ref,
              name: project.name,
              region: project.region,
              organization: project.organization_slug,
              status: project.status,
            },
          });
        }
      } catch (error) {
        sections.push({
          label: 'Project',
          status: 'unavailable',
          data: supabaseFailureMessage(error),
        });
      }
    }
    for (const [label, path, surface] of [
      ['Storage buckets', '/storage/buckets', 'storage'],
      ['Edge functions', '/functions', 'compute'],
    ] as const) {
      try {
        const { value } = await supabaseJson<readonly unknown[]>({
          ...base,
          url: `${SUPABASE_API_BASE}/projects/${encodeURIComponent(ref)}${path}`,
          operation: `Supabase ${label.toLowerCase()} list`,
          surface,
        });
        sections.push({ label, status: 'available', data: value });
      } catch (error) {
        sections.push({ label, status: 'unavailable', data: supabaseFailureMessage(error) });
      }
    }
    return {
      id,
      kind: 'supabase-project',
      ...(name === undefined ? {} : { name }),
      consoleUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(ref)}`,
      sections,
    };
  }
}
