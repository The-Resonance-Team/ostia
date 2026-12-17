import type { ProviderName } from '@ostia/contracts';

/** The one Provider/Service/operation a balanced Context7 Direct grant keeps. */
export type Context7BalancedGrant = {
  readonly id: string;
  readonly provider: 'context7';
  readonly service: 'documentation';
  readonly operation: 'search-documentation';
};

type GrantDefinition = {
  readonly id?: string;
  readonly provider?: ProviderName;
  readonly service?: string;
  readonly template?: string;
  readonly mode?: 'single-account' | 'balanced';
};

/**
 * Read the balanced Context7 grant from a Flow definition.
 *
 * A balanced grant must stay on exactly one Provider, service and operation;
 * anything broader is undefined so issuance fails closed.
 */
export function context7BalancedGrant(
  definition: GrantDefinition | undefined,
): Context7BalancedGrant | undefined {
  if (
    !definition ||
    definition.provider !== 'context7' ||
    definition.service !== 'documentation' ||
    (definition.template !== undefined &&
      definition.template !== 'documentation' &&
      definition.template !== 'search-documentation') ||
    definition.mode !== 'balanced' ||
    typeof definition.id !== 'string'
  )
    return undefined;
  return {
    id: definition.id,
    provider: 'context7',
    service: 'documentation',
    operation: 'search-documentation',
  };
}
