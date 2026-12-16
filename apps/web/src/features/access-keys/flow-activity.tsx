'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { ControlFlow } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { PageHeading } from '@/components/control-page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { manageKeysHref, newKeyHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';
import { fetchFlow, fetchFlows, flowMutation, type FlowRun } from '@/lib/flow-api';
import { fetchAccessKeys } from './api';
import { KeyList } from './key-list';
import { FlowRuns } from './run-history';
export function FlowActivity() {
  const { resource, reload } = useApiResource(fetchFlows);
  if (resource.status === 'loading') return null;
  if (resource.status === 'ready' && !resource.data.length) return null;
  return (
    <section aria-labelledby="key-flow-activity" className="space-y-3">
      <h2 id="key-flow-activity" className="text-base font-semibold">
        Flow activity
      </h2>
      {resource.status === 'error' ? (
        <ApiErrorState message={resource.message} onRetry={reload} />
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {resource.data.map((flow) => (
            <li key={flow.id}>
              <Link
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted focus-visible:ring-2"
                href={scopedHref(manageKeysHref, { flow: flow.id })}
              >
                <span className="min-w-0 break-words text-sm font-medium">{flow.label}</span>
                <span className="text-muted-foreground text-xs">
                  {flow.flowLabel ?? flow.catalogId ?? flow.template}
                  {flow.policy && flow.policy.status !== 'enabled'
                    ? ` · ${flow.policy.status}`
                    : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export function KeyFlow({ id, selectedRun }: { id: string; selectedRun?: string }) {
  const load = useCallback((signal: AbortSignal) => fetchFlow(id, signal), [id]);
  const { resource, reload } = useApiResource(load);
  return (
    <>
      <Link className="w-fit text-sm underline" href={manageKeysHref}>
        Back to Manage keys
      </Link>
      {resource.status === 'loading' && <ApiLoadingState label="Loading Flow" />}
      {resource.status === 'error' && <ApiErrorState message={resource.message} onRetry={reload} />}
      {resource.status === 'ready' && <FlowDetail flow={resource.data} selectedRun={selectedRun} />}
    </>
  );
}

function FlowDetail({ flow, selectedRun }: { flow: ControlFlow; selectedRun?: string }) {
  const keys = useApiResource(fetchAccessKeys);
  const [revision, refreshRuns] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function destroyBucket() {
    if (flow.template !== 'r2' || !window.confirm(`Delete bucket ${flow.scope.bucket}?`)) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const run = await flowMutation<FlowRun>(
        `/${flow.id}/runs`,
        {
          provider: 'cloudflare',
          capability: 'storage',
          account: flow.scope.account,
          kind: 'r2-bucket',
          name: flow.scope.bucket,
          operation: 'destroy',
          options: { jurisdiction: flow.scope.jurisdiction },
        },
        crypto.randomUUID(),
      );
      if (run.status !== 'completed')
        setFailure('Bucket deletion did not complete. Check the Run.');
      refreshRuns((value) => value + 1);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not delete bucket');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <PageHeading
            title={flow.label}
            description={flow.flowLabel ?? flow.catalogId ?? flow.template}
          />
        </CardHeader>
        <CardContent className="space-y-3">
          {flow.policy?.status !== 'enabled' && flow.policy && (
            <p className="text-muted-foreground text-sm">
              {flow.policy.reason ?? flow.policy.status}
            </p>
          )}
          {flow.template === 'r2' ? (
            <div className="space-y-2">
              <p className="text-sm">
                {flow.scope.account} · {flow.scope.bucket} · {flow.scope.jurisdiction}
              </p>
              {flow.scope.unavailable ? (
                <p className="text-muted-foreground text-sm">
                  The original account is unavailable.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={scopedHref('/inventory', {
                        provider: 'cloudflare',
                        capability: 'storage',
                        account: flow.scope.account,
                        kind: 'r2-bucket',
                        resource: flow.scope.bucket,
                        jurisdiction: flow.scope.jurisdiction,
                      })}
                    >
                      View bucket
                    </Link>
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy || flow.policy?.status !== 'enabled'}
                    onClick={() => void destroyBucket()}
                  >
                    Delete bucket
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm">
              {flow.scope.allAccounts
                ? 'Full accounts'
                : flow.scope.accounts
                    .map(
                      ({ provider, account, unavailable }) =>
                        `${provider} / ${account}${unavailable ? ' (unavailable)' : ''}`,
                    )
                    .join(', ')}
            </p>
          )}
          {failure && (
            <p role="alert" className="text-destructive text-sm">
              {failure}
            </p>
          )}
          {flow.policy?.status === 'enabled' && (
            <Button asChild>
              <Link href={scopedHref(newKeyHref, { flow: flow.id })}>Issue another key</Link>
            </Button>
          )}
        </CardContent>
      </Card>
      {(keys.resource.status === 'ready' ||
        (keys.resource.status === 'error' && keys.resource.previous)) && (
        <KeyList
          keys={(keys.resource.status === 'ready'
            ? keys.resource.data
            : (keys.resource.previous ?? [])
          ).filter(({ flowId }) => flowId === flow.id)}
          onChanged={keys.reload}
          currentFlowId={flow.id}
        />
      )}
      {keys.resource.status === 'error' && (
        <ApiErrorState message={keys.resource.message} onRetry={keys.reload} />
      )}
      <FlowRuns key={revision} flow={flow} selectedRun={selectedRun} />
    </div>
  );
}
