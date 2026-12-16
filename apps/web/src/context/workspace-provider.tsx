'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { workspaceQueryKeys, type WorkspaceQueryKeys } from '@/lib/query-keys';
import { workspaceScope } from '@/lib/workspace';

export type WorkspaceValue = {
  /** The tenant slug from the host, or null when the host is not a tenant. */
  readonly workspace: string | null;
  /** The cache scope: the slug or the local scope. */
  readonly scope: string;
  readonly host: string;
  readonly keys: WorkspaceQueryKeys;
};

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

/** Carries the host-resolved Workspace and its query keys through the shell. */
export function WorkspaceProvider({
  workspace,
  host,
  children,
}: {
  workspace: string | null;
  host: string;
  children: ReactNode;
}) {
  const value = useMemo<WorkspaceValue>(
    () => ({
      workspace,
      scope: workspaceScope(workspace),
      host,
      keys: workspaceQueryKeys(workspace),
    }),
    [workspace, host],
  );
  return <WorkspaceContext value={value}>{children}</WorkspaceContext>;
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used within a WorkspaceProvider');
  return value;
}
