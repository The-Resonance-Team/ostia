import type { Capability, InventoryQuery } from '@ostia/contracts';
import { workspaceScope } from './workspace';

/**
 * Every query key of the dashboard, scoped to the Workspace.
 *
 * One browser can visit two Workspaces (two subdomains); a cache entry from
 * one must never answer a request in the other, so the Workspace is the first
 * element of every key. The local scope keeps the same shape in development.
 */
export function workspaceQueryKeys(workspace: string | null) {
  const scope = workspaceScope(workspace);
  const key = (...parts: readonly unknown[]) => [scope, ...parts] as const;
  return {
    scope,
    all: [scope] as const,
    workspace: () => key('workspace'),
    providers: () => key('providers'),
    provider: (name: string) => key('providers', name),
    quotas: (capability?: Capability) => key('quotas', capability ?? 'all'),
    analytics: (range: { from: string; to: string }) => key('analytics', range.from, range.to),
    inventory: (query: Pick<InventoryQuery, 'provider' | 'capability' | 'account'>) =>
      key('inventory', query.provider, query.capability, query.account ?? 'default'),
    settings: () => key('settings'),
    diagnostics: () => key('diagnostics'),
    accessKeys: () => key('access-keys'),
    mcpAccess: () => key('mcp-access'),
  };
}

export type WorkspaceQueryKeys = ReturnType<typeof workspaceQueryKeys>;
