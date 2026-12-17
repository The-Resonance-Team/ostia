import { Injectable } from '@nestjs/common';
import type { GithubActionName, GithubActionResult, GithubActionRequest } from '@ostia/contracts';
import type { GithubAccountDocument } from '../account';
import { GithubConnectionError } from '../errors';

export type GithubActionAvailability = {
  readonly action: GithubActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a GitHub action may do.
 *
 * The baseline serves workflow inventory and access verification only: run
 * reads and workflow dispatches are configuration-only, so they are reported
 * unsupported instead of improvised.
 */
export const GITHUB_ACTION_AVAILABILITY: readonly GithubActionAvailability[] = [
  {
    action: 'read-run',
    supported: false,
    reason: 'GitHub run reads are configuration-only: Control has no verified run detail contract.',
  },
  {
    action: 'dispatch-approved-workflow',
    supported: false,
    reason:
      'GitHub workflow dispatch is configuration-only: Control has no verified dispatch contract.',
  },
];

/** One GitHub action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class GithubActions {
  async act(
    _document: GithubAccountDocument,
    request: GithubActionRequest,
  ): Promise<GithubActionResult> {
    const availability = GITHUB_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new GithubConnectionError(`Unknown GitHub action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
