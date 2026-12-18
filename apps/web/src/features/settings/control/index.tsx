'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Gauge, Server } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

import { ApiErrorState, ApiLoadingState, EmptyState } from '@/components/api-state';
import { useApiResource } from '@/hooks/use-api-resource';
import { CONTROL_API_URL, fetchSettings, type ControlSettings } from '@/lib/control-api';
import { credentialsScopeHref } from '@/lib/control-links';
import { AccountDataCard } from '../account';
import { ContentSection } from '../components/content-section';

export function SettingsControl() {
  const { resource, reload } = useApiResource(fetchSettings);

  return (
    <ContentSection
      title="Control configuration"
      desc="Inspect the runtime configuration and quota settings used by the API."
    >
      <Suspense fallback={null}>
        <RedirectLegacyCredentialScope />
      </Suspense>
      <div className="w-full">
        {resource.status === 'loading' && <ApiLoadingState rows={4} label="Loading settings" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <ConfigCard settings={resource.data} />
            <QuotaLimitsCard settings={resource.data} />
          </div>
        )}
      </div>
      <AccountDataCard />
    </ContentSection>
  );
}

function RedirectLegacyCredentialScope() {
  const params = useSearchParams();
  const router = useRouter();
  const provider = params.get('provider');
  const account = params.get('account') ?? undefined;
  const capability = params.get('capability') ?? undefined;

  useEffect(() => {
    if (provider) router.replace(credentialsScopeHref({ provider, account, capability }));
  }, [router, provider, account, capability]);

  return null;
}

function ConfigCard({ settings }: { settings: ControlSettings }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3} className="flex items-center gap-2">
          <Server className="text-primary size-4" /> Runtime
        </CardTitle>
        <CardDescription>Where the API keeps state and what it talks to.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Field label="Dashboard API origin" value={CONTROL_API_URL} />
          <Field label="API public URL" value={settings.apiUrl ?? 'not set'} />
          <Field label="Data directory" value={settings.dataDir} />
          <Field label="Proxy status URL" value={settings.proxyStatusUrl} />
          <Field
            label="Quota window"
            value={`${new Date(settings.quotaWindow.startedAt).toLocaleString()} → ${new Date(settings.quotaWindow.resetsAt).toLocaleString()}`}
          />
          <Field
            label="Quota cache TTL"
            value={`${Math.round(settings.quotaCacheTtlMs / 1000)}s`}
          />
          <Field
            label="Credentials file"
            value={`${settings.credentials.path} (${settings.credentials.present ? 'present' : 'missing'})`}
          />
        </dl>
      </CardContent>
    </Card>
  );
}

function QuotaLimitsCard({ settings }: { settings: ControlSettings }) {
  const rows = Object.entries(settings.quotas).flatMap(([provider, capabilities]) =>
    Object.entries(capabilities ?? {}).map(([capability, limit]) => ({
      provider,
      capability,
      limit,
    })),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3} className="flex items-center gap-2">
          <Gauge className="text-primary size-4" /> Quota limits
        </CardTitle>
        <CardDescription>
          From <code>CONTROL_QUOTAS</code>. A Provider without a limit has unknown headroom and is
          treated as exhausted.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <EmptyState
            title="No quota limits configured"
            description="Set CONTROL_QUOTAS to give a Provider an allowance the router can count against."
          />
        ) : (
          <ul className="space-y-2 text-sm">
            {rows.map((row) => (
              <li
                key={`${row.provider}:${row.capability}`}
                className="flex items-center justify-between gap-2"
              >
                <span className="capitalize">
                  {row.provider} · {row.capability}
                </span>
                <Badge variant="outline">{row.limit.toLocaleString()} calls</Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-mono text-xs break-all">{value}</dd>
    </div>
  );
}
