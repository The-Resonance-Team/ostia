import { Injectable } from '@nestjs/common';
import type { TursoActionName, TursoActionResult, TursoActionRequest } from '@ostia/contracts';
import type { TursoAccountDocument } from '../account';
import { TursoConnectionError } from '../errors';

export type TursoActionAvailability = {
  readonly action: TursoActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Turso action may do.
 *
 * Query and execute are configuration-only in the baseline: Control has no
 * verified libSQL execution contract, so they are reported unsupported
 * instead of being improvised against a database endpoint.
 */
export const TURSO_ACTION_AVAILABILITY: readonly TursoActionAvailability[] = [
  {
    action: 'query',
    supported: false,
    reason: 'Turso query is configuration-only: Control has no verified libSQL execution contract.',
  },
  {
    action: 'execute',
    supported: false,
    reason:
      'Turso execute is configuration-only: Control has no verified libSQL execution contract.',
  },
];

/** One Turso action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class TursoActions {
  async act(
    _document: TursoAccountDocument,
    request: TursoActionRequest,
  ): Promise<TursoActionResult> {
    const availability = TURSO_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new TursoConnectionError(`Unknown Turso action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
