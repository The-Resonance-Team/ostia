import { Injectable } from '@nestjs/common';
import type { NeonActionName, NeonActionResult, NeonActionRequest } from '@ostia/contracts';
import type { NeonAccountDocument } from '../account';
import { NeonConnectionError } from '../errors';
import { NEON_API_BASE, neonJson, type NeonFetch } from '../http';

export type NeonActionAvailability = {
  readonly action: NeonActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Neon action may do.
 *
 * Query and execute are configuration-only in the baseline: Control has no
 * verified SQL execution contract, so they are reported unsupported instead
 * of being improvised. Listing branches is a safe read.
 */
export const NEON_ACTION_AVAILABILITY: readonly NeonActionAvailability[] = [
  { action: 'list-branches', supported: true },
  {
    action: 'query',
    supported: false,
    reason: 'Neon query is configuration-only: Control has no verified SQL execution contract.',
  },
  {
    action: 'execute',
    supported: false,
    reason: 'Neon execute is configuration-only: Control has no verified SQL execution contract.',
  },
];

export type NeonActionOptions = {
  readonly fetch?: NeonFetch;
  readonly timeoutMs?: number;
};

type NeonBranch = { readonly id: string; readonly name?: string; readonly primary?: boolean };

/** One Neon action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class NeonActions {
  private readonly fetchImpl: NeonFetch;
  private readonly timeoutMs: number;

  constructor(options: NeonActionOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async act(document: NeonAccountDocument, request: NeonActionRequest): Promise<NeonActionResult> {
    const availability = NEON_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new NeonConnectionError(`Unknown Neon action "${String(request.action)}".`);
    if (!availability.supported)
      return {
        action: request.action,
        supported: false,
        ...(availability.reason === undefined ? {} : { reason: availability.reason }),
      };
    const projectId = request.projectId ?? document.scope.projectId;
    if (projectId === undefined)
      throw new NeonConnectionError('Enter a project id or set one in the Account scope.');
    const { value } = await neonJson<{ branches?: readonly NeonBranch[] }>({
      fetchImpl: this.fetchImpl,
      apiKey: document.apiKey,
      url: `${NEON_API_BASE}/projects/${encodeURIComponent(projectId)}/branches`,
      operation: 'Neon branch list',
      timeoutMs: this.timeoutMs,
    });
    return {
      action: 'list-branches',
      supported: true,
      detail: {
        projectId,
        branches: (value.branches ?? []).map((branch) => ({
          id: branch.id,
          name: branch.name ?? branch.id,
          primary: branch.primary ?? false,
        })),
      },
    };
  }
}
