import { Injectable } from '@nestjs/common';
import type { AzureActionName, AzureActionResult, AzureActionRequest } from '@ostia/contracts';
import type { AzureAccountDocument } from '../account';
import { AzureConnectionError } from '../errors';

export type AzureActionAvailability = {
  readonly action: AzureActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/**
 * What an Azure action may do.
 *
 * The baseline serves inventory only: app, function and model handlers are
 * configuration-only, so they are reported unsupported instead of improvised.
 */
export const AZURE_ACTION_AVAILABILITY: readonly AzureActionAvailability[] = [
  {
    action: 'invoke-app',
    supported: false,
    reason:
      'Azure App Service invoke is configuration-only: Control has no verified invoke handler.',
  },
  {
    action: 'invoke-function',
    supported: false,
    reason: 'Azure Functions invoke is configuration-only: Control has no verified invoke handler.',
  },
  {
    action: 'infer',
    supported: false,
    reason:
      'Azure OpenAI inference is configuration-only: Control has no verified inference contract.',
  },
];

/** One Azure action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class AzureActions {
  async act(
    _document: AzureAccountDocument,
    request: AzureActionRequest,
  ): Promise<AzureActionResult> {
    const availability = AZURE_ACTION_AVAILABILITY.find(({ action }) => action === request.action);
    if (availability === undefined)
      throw new AzureConnectionError(`Unknown Azure action "${String(request.action)}".`);
    return {
      action: request.action,
      supported: availability.supported,
      ...(availability.reason === undefined ? {} : { reason: availability.reason }),
    };
  }
}
