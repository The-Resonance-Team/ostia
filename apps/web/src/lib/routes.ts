/**
 * The dashboard URL contract.
 *
 * Route files and navigation read these constants; the ported feature code
 * keeps its own literal links, and `routes.test.ts` proves the two agree.
 * Query keys are the filters and tabs the ported screens read from the URL.
 */
export const routes = {
  overview: '/',
  connections: '/connections',
  providers: '/connections/providers',
  provider: (name: string) => `/connections/providers/${encodeURIComponent(name)}`,
  providerDetail: '/connections/providers/detail',
  inventory: '/inventory',
  analytics: '/analytics',
  quotas: '/analytics/quotas',
  history: '/analytics/history',
  apiKeys: '/api-keys',
  manageKeys: '/api-keys/manage',
  newKey: '/api-keys/new',
  flows: '/flows',
  mcpAccess: '/mcp-access',
  system: '/system',
  settings: '/settings',
  appearance: '/settings/appearance',
  legacy: {
    providers: '/providers',
    services: '/services',
    credentials: '/credentials',
    quotas: '/quotas',
  },
} as const;

/** The query parameters the dashboard reads; keep names stable across links. */
export const query = {
  provider: 'provider',
  account: 'account',
  capability: 'capability',
  tab: 'tab',
  status: 'status',
  q: 'q',
  sort: 'sort',
  dir: 'dir',
  range: 'range',
  resource: 'resource',
  kind: 'kind',
  jurisdiction: 'jurisdiction',
  returnTo: 'returnTo',
} as const;
