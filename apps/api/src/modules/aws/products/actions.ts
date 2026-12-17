import { Injectable } from '@nestjs/common';
import type { AwsActionName, AwsActionResult, AwsActionRequest } from '@ostia/contracts';
import type { AwsAccountDocument } from '../account';
import { AwsConnectionError } from '../errors';

export type AwsActionAvailability = {
  readonly action: AwsActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What an AWS action may do.
 *
 * The baseline serves inventory only: invoke, object, SQL and item handlers are
 * configuration-only, so they are reported unsupported instead of improvised.
 */
export const AWS_ACTION_AVAILABILITY: readonly AwsActionAvailability[] = [
  {
    action: 'invoke-function',
    supported: false,
    reason: 'AWS Lambda invoke is configuration-only: Control has no verified invoke handler.',
  },
  {
    action: 'read-object',
    supported: false,
    reason: 'AWS S3 object reads are configuration-only: Control has no verified object handler.',
  },
  {
    action: 'query-database',
    supported: false,
    reason: 'AWS RDS query is configuration-only: Control has no verified SQL execution contract.',
  },
  {
    action: 'read-table',
    supported: false,
    reason: 'AWS DynamoDB item reads are configuration-only: Control has no verified item handler.',
  },
];

/** One AWS action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class AwsActions {
  async act(_document: AwsAccountDocument, request: AwsActionRequest): Promise<AwsActionResult> {
    const availability = AWS_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new AwsConnectionError(`Unknown AWS action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
