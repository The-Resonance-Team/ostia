'use client';

import type { FlowDefinition } from '@ostia/contracts';
import { useApiResource } from '@/hooks/use-api-resource';
import type { Provider } from '@/lib/control-api';
import { fetchFlowCatalog } from '@/lib/flow-api';
import type { ConnectionDirectory } from '../model';
import { ServiceDirectory, type CatalogError } from './services';

/** Stable empty catalog: a fresh [] would invalidate every memo below. */
const NO_FLOWS: FlowDefinition[] = [];

/** Services tab: one Provider's service directory with its Access Flows. */
export function ProviderServices({
  provider,
  directory,
  capability,
  reload,
}: {
  provider: Provider;
  directory: ConnectionDirectory;
  capability?: string;
  reload: () => void;
}) {
  const catalog = useApiResource(fetchFlowCatalog);
  const flows = catalog.resource.status === 'ready' ? catalog.resource.data.flows : NO_FLOWS;
  const catalogError: CatalogError | undefined =
    catalog.resource.status === 'error'
      ? { message: catalog.resource.message, retry: catalog.reload }
      : undefined;
  return (
    <ServiceDirectory
      provider={provider.name}
      directory={directory}
      capability={capability}
      flows={flows}
      catalogError={catalogError}
      onRefresh={() => {
        reload();
        catalog.reload();
      }}
    />
  );
}
