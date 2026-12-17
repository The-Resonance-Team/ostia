import { Injectable } from '@nestjs/common';
import type { AtlasActionName, AtlasActionResult, AtlasActionRequest } from '@ostia/contracts';
import type { AtlasAccountDocument } from '../account';
import { AtlasConnectionError } from '../errors';

export type AtlasActionAvailability = {
  readonly action: AtlasActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What an Atlas action may do.
 *
 * Query and execute are configuration-only in the baseline: Control has no
 * verified MongoDB data-plane contract, so they are reported unsupported
 * instead of being improvised against a cluster.
 */
export const ATLAS_ACTION_AVAILABILITY: readonly AtlasActionAvailability[] = [
  {
    action: 'query',
    supported: false,
    reason:
      'Atlas query is configuration-only: Control has no verified MongoDB data-plane contract.',
  },
  {
    action: 'execute',
    supported: false,
    reason:
      'Atlas execute is configuration-only: Control has no verified MongoDB data-plane contract.',
  },
];

/** One Atlas action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class AtlasActions {
  async act(
    _document: AtlasAccountDocument,
    request: AtlasActionRequest,
  ): Promise<AtlasActionResult> {
    const availability = ATLAS_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new AtlasConnectionError(`Unknown Atlas action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
