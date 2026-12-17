import { Injectable } from '@nestjs/common';
import type {
  GoogleCloudActionName,
  GoogleCloudActionResult,
  GoogleCloudActionRequest,
} from '@ostia/contracts';
import type { GoogleCloudAccountDocument } from '../account';
import { GoogleCloudConnectionError } from '../errors';

export type GoogleCloudActionAvailability = {
  readonly action: GoogleCloudActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Google Cloud action may do.
 *
 * The baseline serves inventory only: Run, Functions and Pub/Sub handlers are
 * configuration-only, so they are reported unsupported instead of improvised.
 */
export const GOOGLE_CLOUD_ACTION_AVAILABILITY: readonly GoogleCloudActionAvailability[] = [
  {
    action: 'invoke-service',
    supported: false,
    reason: 'Cloud Run invoke is configuration-only: Control has no verified invoke handler.',
  },
  {
    action: 'run-job',
    supported: false,
    reason: 'Cloud Run job execution is configuration-only: Control has no verified run handler.',
  },
  {
    action: 'invoke-function',
    supported: false,
    reason: 'Cloud Functions invoke is configuration-only: Control has no verified invoke handler.',
  },
  {
    action: 'publish-message',
    supported: false,
    reason: 'Pub/Sub publish is configuration-only: Control has no verified publish handler.',
  },
];

/** One Google Cloud action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class GoogleCloudActions {
  async act(
    _document: GoogleCloudAccountDocument,
    request: GoogleCloudActionRequest,
  ): Promise<GoogleCloudActionResult> {
    const availability = GOOGLE_CLOUD_ACTION_AVAILABILITY.find(
      ({ action }) => action === request.action,
    );
    if (availability === undefined)
      throw new GoogleCloudConnectionError(
        `Unknown Google Cloud action "${String(request.action)}".`,
      );
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
