import type { ProviderName } from '@ostia/contracts';

/** The one Provider/Service/operation a balanced Firecrawl Direct grant keeps. */
export type FirecrawlBalancedGrant = {
  readonly id: string;
  readonly provider: 'firecrawl';
  readonly service: 'search';
  readonly operation: 'search-web';
};

type GrantDefinition = {
  readonly id?: string;
  readonly provider?: ProviderName;
  readonly service?: string;
  readonly template?: string;
  readonly mode?: 'single-account' | 'balanced';
};

/**
 * Read the balanced Firecrawl grant from a Flow definition.
 *
 * A balanced grant must stay on exactly one Provider, service and operation;
 * anything broader is undefined so issuance fails closed.
 */
export function firecrawlBalancedGrant(
  definition: GrantDefinition | undefined,
): FirecrawlBalancedGrant | undefined {
  if (
    !definition ||
    definition.provider !== 'firecrawl' ||
    definition.service !== 'search' ||
    (definition.template !== undefined &&
      definition.template !== 'search' &&
      definition.template !== 'search-web') ||
    definition.mode !== 'balanced' ||
    typeof definition.id !== 'string'
  )
    return undefined;
  return {
    id: definition.id,
    provider: 'firecrawl',
    service: 'search',
    operation: 'search-web',
  };
}
