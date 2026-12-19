'use client';

import { useSearchParams } from 'next/navigation';
import { PROVIDER_NAMES } from '@ostia/contracts';
import { QueryRedirect } from '@/components/query-redirect';
import {
  providerDetailHref,
  providerDetailPath,
  providerDirectoryHref,
  scopedHref,
} from '@/lib/control-links';
import { isProviderDisabled } from '@/lib/provider-availability';

/**
 * The old provider and service pages now live under Connections. Each legacy
 * page keeps its route and forwards the query.
 */
function LegacyRedirect({
  href,
  label,
}: {
  href: (params: URLSearchParams) => string;
  label: string;
}) {
  const params = useSearchParams();
  return <QueryRedirect href={href(params)} label={label} />;
}

export function ProvidersRedirect() {
  return (
    <LegacyRedirect
      label="Open Providers"
      href={(params) => {
        const provider = params.get('provider');
        const quotaProvider = params.get('quotaProvider');
        const capability = params.get('quotaCapability');
        const quotaScope = quotaProvider ?? (capability && provider);
        if (quotaScope)
          return providerDetailHref(quotaScope, {
            tab: 'accounts',
            account: params.get('quotaAccount'),
            capability,
          });
        return scopedHref('/connections/providers', {
          provider,
          capability: params.get('capability'),
          q: params.get('q'),
          status: params.get('status'),
        });
      }}
    />
  );
}

export function ServicesRedirect() {
  return (
    <LegacyRedirect
      label="Open Services"
      href={(params) => {
        const provider = params.get('provider');
        const shared = {
          capability: params.get('capability'),
          q: params.get('q'),
          status: params.get('status'),
        };
        return provider
          ? providerDetailHref(provider, { tab: 'services', ...shared })
          : scopedHref('/connections/providers', shared);
      }}
    />
  );
}

export function ProviderDetailRedirect() {
  const params = useSearchParams();
  const provider = PROVIDER_NAMES.find((name) => name === params.get('provider'));
  const scope = new URLSearchParams(params.toString());
  scope.delete('provider');
  const path =
    provider && !isProviderDisabled(provider)
      ? providerDetailPath(provider)
      : providerDirectoryHref;
  const href = `${path}${scope.size ? `?${scope}` : ''}`;
  return <QueryRedirect href={href} label="Open Provider" preserveHash />;
}
