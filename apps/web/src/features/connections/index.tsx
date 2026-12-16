'use client';

import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { useApiResource } from '@/hooks/use-api-resource';
import { ConnectionOverview } from './overview';
import { loadConnections } from './model';

export function Connections() {
  const { resource, reload } = useApiResource(loadConnections);
  return (
    <>
      <ControlHeader section="Connections" />
      <Main className="space-y-5">
        <PageHeading
          title="Connections"
          description="Review provider connections, credential setup, and access checks."
        />
        {resource.status === 'loading' && <ApiLoadingState label="Loading connections" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && <ConnectionOverview directory={resource.data} />}
      </Main>
    </>
  );
}
