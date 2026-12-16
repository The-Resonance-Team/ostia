'use client';

import { useCallback, useState } from 'react';
import type { AccessKeyIssued } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchFlowRuns, flowMutation, type FlowRecord, type FlowRun } from '@/lib/flow-api';

export function FlowRuns({ flow, selectedRun }: { flow: FlowRecord; selectedRun?: string }) {
  const load = useCallback((signal: AbortSignal) => fetchFlowRuns(flow.id, signal), [flow.id]);
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading') return <ApiLoadingState label="Loading Runs" />;
  if (resource.status === 'error')
    return <ApiErrorState message={resource.message} onRetry={reload} />;
  if (!resource.data.length)
    return (
      <EmptyState
        title="No Runs yet"
        description="Key issuance, resource operations and search activity will appear here."
      />
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Run history</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {resource.data.map((run) => (
          <RunDetail key={run.id} run={run} selected={run.id === selectedRun} onUpdate={reload} />
        ))}
      </CardContent>
    </Card>
  );
}

export function RunDetail({
  run,
  onUpdate,
  selected,
}: {
  run: FlowRun;
  onUpdate: (run: FlowRun) => void;
  selected?: boolean;
}) {
  const [secret, setSecret] = useState<AccessKeyIssued['credentials']>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function action(operation: 'rollback' | 'secret' | 'rotate') {
    setBusy(true);
    setError(undefined);
    try {
      const path = `/${run.flow}/runs/${run.id}/${operation}`;
      if (operation === 'secret')
        setSecret(await flowMutation<AccessKeyIssued['credentials']>(path, {}));
      else {
        setSecret(undefined);
        onUpdate(await flowMutation<FlowRun>(path, {}));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Run update failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-lg border p-3" open={secret || selected ? true : undefined}>
      <summary className="cursor-pointer text-sm font-medium">
        {run.request.name} · {run.status.replaceAll('-', ' ')} ·{' '}
        {new Date(run.createdAt).toLocaleString()}
      </summary>
      <p className="text-muted-foreground mt-2 break-all text-xs">
        Run {run.id} · {run.revision}
      </p>
      <ol className="mt-2 space-y-1 text-sm">
        {run.steps.map(({ stage, outcome, decisionId }) => (
          <li key={`${stage}:${outcome}:${decisionId ?? ''}`}>
            {stage} · {outcome}
          </li>
        ))}
      </ol>
      {error && (
        <p className="text-destructive mt-2 text-sm" role="alert">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(run.status === 'rollback-pending' ||
          (run.status === 'running' && run.request.operation !== 'act')) && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void action('rollback')}
          >
            Retry cleanup
          </Button>
        )}
        {run.kind !== 'key-issuance' && run.status === 'completed' && run.keyId && (
          <>
            <Button
              size="sm"
              disabled={busy || Boolean(secret)}
              onClick={() => void action('secret')}
            >
              Receive secret
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Rotate this key and invalidate its previous secret?'))
                  void action('rotate');
              }}
            >
              Rotate key
            </Button>
          </>
        )}
      </div>
      {secret?.type === 'r2' && (
        <dl className="mt-3 grid gap-2 text-sm">
          {Object.entries(secret)
            .filter(([field]) => field !== 'type')
            .map(([field, value]) => (
              <div key={field}>
                <dt>{field}</dt>
                <dd className="break-all font-mono">{value}</dd>
              </div>
            ))}
        </dl>
      )}
    </details>
  );
}
