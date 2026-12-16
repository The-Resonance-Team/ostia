'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { PageHeading } from '@/components/control-page';
import { Button } from '@/components/ui/button';
import { useApiResource } from '@/hooks/use-api-resource';
import { manageKeysHref, newKeyHref } from '@/lib/access-key-links';
import { fetchFullFlowCatalog } from '@/lib/flow-api';
import { fetchIssuanceOptions } from './api';
import { IssueKeyForm, type IssueKeyPrefill } from './issue-key-form';
import { KeyFlowCatalog } from './key-flow-catalog';

type Selection = { catalogId?: string; flowId?: string };
type CreateKeyProps = Selection & { legacyType?: string; prefill: IssueKeyPrefill };

export function CreateKey({ catalogId, flowId, legacyType, prefill }: CreateKeyProps) {
  // Once issued, Done is the way forward and the back link would go to the same page.
  const [issued, setIssued] = useState(false);
  return (
    <>
      {!issued && (
        <Link
          className="inline-flex w-fit items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          href={manageKeysHref}
        >
          <ArrowLeft className="size-4" /> Manage keys
        </Link>
      )}
      <PageHeading
        title={flowId ? 'Issue another key' : 'Create API key'}
        description={
          catalogId || flowId
            ? 'Review the account, permissions and expiration for this key.'
            : 'Browse the Flow catalog and choose a Flow to create a key.'
        }
      />
      {catalogId || flowId ? (
        <PrepareKey
          catalogId={catalogId}
          flowId={flowId}
          prefill={prefill}
          onIssued={() => setIssued(true)}
        />
      ) : (
        <ChooseKeyFlow legacyType={legacyType} prefill={prefill} onIssued={() => setIssued(true)} />
      )}
    </>
  );
}

function IssuanceError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="space-y-3">
      <ApiErrorState title="Could not prepare key issuance" message={message} onRetry={retry} />
      <Button variant="outline" asChild>
        <Link href={newKeyHref}>Choose a Flow</Link>
      </Button>
    </div>
  );
}

function ChooseKeyFlow({
  legacyType,
  prefill,
  onIssued,
}: {
  legacyType?: string;
  prefill: IssueKeyPrefill;
  onIssued: () => void;
}) {
  const { resource, reload } = useApiResource(fetchFullFlowCatalog);
  if (resource.status === 'loading') return <ApiLoadingState label="Loading access Flows" />;
  if (resource.status === 'error')
    return <IssuanceError message={resource.message} retry={reload} />;
  const options = resource.data.flows;
  const selected = legacyType
    ? options.find((flow) => flow.template === legacyType || flow.id === legacyType)
    : undefined;
  if (selected?.status === 'enabled' && selected.template)
    return <PrepareKey catalogId={selected.id} prefill={prefill} onIssued={onIssued} />;
  if (!options.length)
    return (
      <EmptyState
        title="No access Flows available"
        description="Check the deployed Flow policy before issuing a key."
      />
    );

  return <KeyFlowCatalog flows={options} prefill={prefill} />;
}

function PrepareKey({
  catalogId,
  flowId,
  prefill,
  onIssued,
}: Selection & { prefill: IssueKeyPrefill; onIssued: () => void }) {
  const load = useCallback(
    (signal: AbortSignal) => fetchIssuanceOptions({ catalogId, flowId }, signal),
    [catalogId, flowId],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading') return <ApiLoadingState label="Checking Flow and accounts" />;
  if (resource.status === 'error')
    return <IssuanceError message={resource.message} retry={reload} />;
  return <IssueKeyForm options={resource.data} prefill={prefill} onIssued={onIssued} />;
}
