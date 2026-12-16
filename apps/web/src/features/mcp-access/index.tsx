'use client';

import { useCallback, useState } from 'react';
import type { McpAuthorization } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { Button } from '@/components/ui/button';
import { useApiResource } from '@/hooks/use-api-resource';
import { request } from '@/lib/control-api';

const endpoint = process.env.NEXT_PUBLIC_CONTROL_MCP_URL;
const levels = { read: 'Read', write: 'Write', full: 'Full access' } as const;

export function McpAccess() {
  const load = useCallback(
    (signal: AbortSignal) => request<McpAuthorization[]>('/mcp-access/authorizations', { signal }),
    [],
  );
  const { resource, reload } = useApiResource(load);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  async function revoke(id: string) {
    setBusy(id);
    setError(undefined);
    try {
      await request<void>(`/mcp-access/authorizations/${id}/revoke`, { method: 'POST' });
      reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not revoke the authorization');
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <>
      <ControlHeader section="MCP Access" />
      <Main className="space-y-5">
        <PageHeading
          title="MCP Access"
          description="Connect from an MCP client and manage its OAuth grant."
        />
        {endpoint && (
          <p className="rounded-lg border p-3 text-sm">
            MCP endpoint <code className="break-all">{endpoint}</code>
          </p>
        )}
        {error && <ApiErrorState message={error} />}
        {resource.status === 'loading' && <ApiLoadingState label="Loading authorizations" />}
        {resource.status === 'error' && (
          <>
            <ApiErrorState message={resource.message} onRetry={reload} />
          </>
        )}
        {resource.status === 'ready' &&
          (resource.data.length ? (
            <ul className="divide-y rounded-lg border">
              {resource.data.map((grant) => (
                <li key={grant.id} className="flex flex-wrap justify-between gap-3 p-4">
                  <div className="space-y-1">
                    <p className="font-medium">{grant.clientName}</p>
                    <p className="text-sm">
                      {levels[grant.level]} · {grant.revokedAt ? 'Revoked' : 'Active'}
                    </p>
                    <p className="text-muted-foreground break-all text-xs">
                      Client {grant.clientId} · Approved{' '}
                      <time dateTime={grant.createdAt}>
                        {new Date(grant.createdAt).toLocaleString()}
                      </time>
                    </p>
                    <ul className="text-muted-foreground text-sm">
                      {grant.services.map((scope) => (
                        <li key={`${scope.provider}:${scope.capability}`}>
                          {scope.capability} · {scope.provider} ·{' '}
                          {scope.fullAccounts
                            ? 'Full accounts'
                            : `${scope.accountIds.length} selected account(s)`}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {!grant.revokedAt && (
                    <Button
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Revoke access for ${grant.clientName}, approved ${new Date(grant.createdAt).toLocaleString()}?`,
                          )
                        )
                          void revoke(grant.id);
                      }}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No MCP authorizations"
              description="Connect Control from your MCP client to review and approve access."
            />
          ))}
      </Main>
    </>
  );
}
