import { Injectable } from '@nestjs/common';
import type { SentryActionName, SentryActionResult, SentryActionRequest } from '@ostia/contracts';
import type { SentryAccountDocument } from '../account';
import { SentryConnectionError } from '../errors';

export type SentryActionAvailability = {
  readonly action: SentryActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Sentry action may do.
 *
 * The baseline serves project inventory only: issue and event reads and event
 * ingestion are configuration-only, so they are reported unsupported instead
 * of improvised.
 */
export const SENTRY_ACTION_AVAILABILITY: readonly SentryActionAvailability[] = [
  {
    action: 'read-issues',
    supported: false,
    reason:
      'Sentry issue reads are configuration-only: Control has no verified issue query contract.',
  },
  {
    action: 'read-events',
    supported: false,
    reason:
      'Sentry event reads are configuration-only: Control has no verified event query contract.',
  },
  {
    action: 'ingest-event',
    supported: false,
    reason:
      'Sentry event ingestion is configuration-only: Control has no verified ingestion contract.',
  },
];

/** One Sentry action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class SentryActions {
  async act(
    _document: SentryAccountDocument,
    request: SentryActionRequest,
  ): Promise<SentryActionResult> {
    const availability = SENTRY_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new SentryConnectionError(`Unknown Sentry action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
