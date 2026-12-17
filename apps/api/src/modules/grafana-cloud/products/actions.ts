import { Injectable } from '@nestjs/common';
import type {
  GrafanaCloudActionName,
  GrafanaCloudActionResult,
  GrafanaCloudActionRequest,
} from '@ostia/contracts';
import type { GrafanaCloudAccountDocument } from '../account';
import { GrafanaCloudConnectionError } from '../errors';

export type GrafanaCloudActionAvailability = {
  readonly action: GrafanaCloudActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What a Grafana Cloud action may do.
 *
 * The baseline serves stack inventory only: metrics, logs and traces reads are
 * configuration-only, so they are reported unsupported instead of improvised.
 */
export const GRAFANA_CLOUD_ACTION_AVAILABILITY: readonly GrafanaCloudActionAvailability[] = [
  {
    action: 'read-metrics',
    supported: false,
    reason:
      'Grafana Cloud metrics reads are configuration-only: Control has no verified metrics query contract.',
  },
  {
    action: 'read-logs',
    supported: false,
    reason:
      'Grafana Cloud logs reads are configuration-only: Control has no verified logs query contract.',
  },
  {
    action: 'read-traces',
    supported: false,
    reason:
      'Grafana Cloud traces reads are configuration-only: Control has no verified traces query contract.',
  },
];

/** One Grafana Cloud action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class GrafanaCloudActions {
  async act(
    _document: GrafanaCloudAccountDocument,
    request: GrafanaCloudActionRequest,
  ): Promise<GrafanaCloudActionResult> {
    const availability = GRAFANA_CLOUD_ACTION_AVAILABILITY.find(
      ({ action }) => action === request.action,
    );
    if (availability === undefined)
      throw new GrafanaCloudConnectionError(
        `Unknown Grafana Cloud action "${String(request.action)}".`,
      );
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
