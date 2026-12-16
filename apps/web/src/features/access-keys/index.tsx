'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Plus } from 'lucide-react';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { PageHeading } from '@/components/control-page';
import { Button } from '@/components/ui/button';
import { useApiResource } from '@/hooks/use-api-resource';
import { newKeyHref } from '@/lib/access-key-links';
import { fetchAccessKeys } from './api';
import { KeyList } from './key-list';
import { CreateKey } from './issuance';
import { FlowActivity, KeyFlow } from './flow-activity';

export function NewAccessKey() {
  const params = useSearchParams();
  return (
    <CreateKey
      key={params.toString()}
      catalogId={params.get('catalog') ?? undefined}
      flowId={params.get('flow') ?? undefined}
      legacyType={params.get('type') ?? undefined}
      prefill={{
        account: params.get('account') ?? undefined,
        bucket: params.get('bucket') ?? undefined,
        jurisdiction: params.get('jurisdiction') ?? undefined,
      }}
    />
  );
}

export function ManageAccessKeys() {
  const params = useSearchParams();
  const flow = params.get('flow');
  if (flow) return <KeyFlow key={flow} id={flow} selectedRun={params.get('run') ?? undefined} />;
  return <KeyInventory />;
}

function KeyInventory() {
  const load = useCallback((signal: AbortSignal) => fetchAccessKeys(signal), []);
  const { resource, reload } = useApiResource(load);
  const keys =
    resource.status === 'ready'
      ? resource.data
      : resource.status === 'error'
        ? resource.previous
        : undefined;
  return (
    <>
      <PageHeading
        title="Manage API keys"
        description="Review issued keys, connection details and Flow activity."
        actions={
          <Button asChild>
            <Link href={newKeyHref}>
              <Plus /> Create API key
            </Link>
          </Button>
        }
      />
      {resource.status === 'loading' && <ApiLoadingState label="Loading access keys" />}
      {resource.status === 'error' && <ApiErrorState message={resource.message} onRetry={reload} />}
      {keys && <KeyList keys={keys} onChanged={reload} createHref={newKeyHref} />}
      <FlowActivity />
    </>
  );
}
