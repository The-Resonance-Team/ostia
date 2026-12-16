import { Injectable } from '@nestjs/common';
import type { CloudflareProductPathState } from '@ostia/contracts';
import { FlowPolicy } from '../../../flows/flow-policy';

export type R2PathStates = Readonly<
  Record<'existing-bucket' | 'new-bucket', CloudflareProductPathState>
>;

/**
 * The R2 Flow's path states as the checked-in catalog and policy define them.
 *
 * The new-bucket path is disabled there ("needs measured R2 allowance"), so
 * the API refuses it and the UI shows it disabled: the product never pretends
 * the path is available.
 */
@Injectable()
export class R2ProductCatalog {
  private readonly policy = new FlowPolicy();

  paths(): R2PathStates {
    const definition = this.policy.definition('r2');
    const state = (path: 'existing-bucket' | 'new-bucket'): CloudflareProductPathState =>
      definition?.paths[path] ?? {
        status: 'disabled',
        reason: 'The R2 Flow is not in the catalog.',
      };
    return { 'existing-bucket': state('existing-bucket'), 'new-bucket': state('new-bucket') };
  }
}

/** The catalog disabled the requested R2 path; the API answers 409. */
export class R2PathDisabledError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'R2PathDisabledError';
  }
}
