import { Injectable } from '@nestjs/common';
import type { VercelActionName, VercelActionResult, VercelActionRequest } from '@ostia/contracts';
import type { VercelAccountDocument } from '../account';
import { VercelConnectionError } from '../errors';

export type VercelActionAvailability = {
  readonly action: VercelActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Vercel action may do.
 *
 * The baseline serves deployment inventory only: the deployment trigger, the
 * notification configuration read and the observability read are
 * configuration-only, so they are reported unsupported instead of improvised.
 */
export const VERCEL_ACTION_AVAILABILITY: readonly VercelActionAvailability[] = [
  {
    action: 'trigger-approved-deployment',
    supported: false,
    reason:
      'Vercel deployment triggers are configuration-only: Control has no verified deployment write contract.',
  },
  {
    action: 'read-notification-configuration',
    supported: false,
    reason:
      'Vercel notification configuration is configuration-only: the baseline has no Vercel notification adapter.',
  },
  {
    action: 'read-observations',
    supported: false,
    reason:
      'Vercel observability is configuration-only: the baseline has no Vercel monitoring adapter.',
  },
];

/** One Vercel action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class VercelActions {
  async act(
    _document: VercelAccountDocument,
    request: VercelActionRequest,
  ): Promise<VercelActionResult> {
    const availability = VERCEL_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new VercelConnectionError(`Unknown Vercel action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
