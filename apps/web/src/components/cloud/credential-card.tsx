'use client';

import { useCallback } from 'react';
import type { ProviderName } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CredentialFields } from '@/features/connections/credential-fields';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchSettings } from '@/lib/control-api';

/**
 * The Hub credential editor for one Provider Account.
 *
 * The fields come from the same settings read the editor always used, so its
 * visuals and behavior are unchanged; this card only loads them for a
 * provider-first workspace.
 */
export function CloudCredentialCard({
  provider,
  account,
  title,
  hint,
}: {
  provider: ProviderName;
  account?: string;
  title: string;
  hint: string;
}) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const settings = await fetchSettings(signal);
      return {
        fields: settings.credentials.fields.filter(
          (field) =>
            field.provider === provider && (account === undefined || field.account === account),
        ),
      };
    },
    [provider, account],
  );
  const { resource, reload } = useApiResource(load);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground mb-3 text-sm">{hint}</p>
        {resource.status === 'loading' && <ApiLoadingState rows={4} label="Loading credentials" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <CredentialFields fields={[...resource.data.fields]} onChanged={reload} />
        )}
      </CardContent>
    </Card>
  );
}
