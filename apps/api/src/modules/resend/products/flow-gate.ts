import type { ProviderName, ResendFlowGate } from '@ostia/contracts';

/** The balanced email Flow whose gate keeps it disabled. */
export const RESEND_BALANCED_FLOW = 'resend.email.balanced-control';

type FlowState = { readonly status: 'enabled' | 'disabled' | 'retired'; readonly reason?: string };

type FlowStateReader = {
  status(id: string): FlowState;
  byId?(id: string): { provider?: ProviderName; service?: string; template?: string } | undefined;
};

/**
 * The balanced email Flow's state.
 *
 * It stays disabled until independent verified quota pools and equivalent
 * sender grants exist; the module reports the policy's own state so a caller
 * never guesses that email balancing is available.
 */
export function resendBalancedFlowGate(policy: FlowStateReader): ResendFlowGate {
  const state = policy.status(RESEND_BALANCED_FLOW);
  return {
    flow: RESEND_BALANCED_FLOW,
    status: state.status,
    ...(state.reason === undefined ? {} : { reason: state.reason }),
  };
}

/** The one Provider/Service/operation a balanced Resend grant keeps. */
export type ResendBalancedGrant = {
  readonly id: string;
  readonly provider: 'resend';
  readonly service: 'email';
  readonly operation: 'send-email';
};

type GrantDefinition = {
  readonly id?: string;
  readonly provider?: ProviderName;
  readonly service?: string;
  readonly template?: string;
  readonly mode?: 'single-account' | 'balanced';
};

/** Read the balanced Resend grant; anything broader is undefined (fail closed). */
export function resendBalancedGrant(
  definition: GrantDefinition | undefined,
): ResendBalancedGrant | undefined {
  if (
    !definition ||
    definition.provider !== 'resend' ||
    definition.service !== 'email' ||
    (definition.template !== undefined && definition.template !== 'send-email') ||
    definition.mode !== 'balanced' ||
    typeof definition.id !== 'string'
  )
    return undefined;
  return { id: definition.id, provider: 'resend', service: 'email', operation: 'send-email' };
}
