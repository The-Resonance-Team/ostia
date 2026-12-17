import type { InventoryQuery } from '@ostia/contracts';

export function scopedHref(path: string, query: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  return params.size ? `${path}?${params}` : path;
}

export const providerDirectoryHref = '/connections/providers';

export function providerDetailPath(provider: string) {
  return `${providerDirectoryHref}/${encodeURIComponent(provider)}`;
}

export function providerDetailHref(
  provider: string,
  scope: {
    tab?: 'accounts' | 'services' | 'tokens';
    account?: string | null;
    capability?: string | null;
    status?: string | null;
    q?: string | null;
    add?: '1';
    manage?: string;
    activity?: string;
    returnTo?: string;
  } = {},
) {
  return scopedHref(providerDetailPath(provider), scope);
}

export function connectProviderHref(provider?: string | null, capability?: string) {
  return provider
    ? providerDetailHref(provider, { tab: 'accounts', capability })
    : scopedHref(providerDirectoryHref, { capability });
}

export const cloudflareConnectionHref = `${scopedHref('/connections/cloudflare', { tab: 'tokens' })}#cloudflare-connection`;

export function credentialsScopeHref(
  { provider, account, capability }: Partial<InventoryQuery>,
  returnTo?: string,
): string {
  if (!provider) return providerDirectoryHref;
  const tab = account && !capability ? 'accounts' : 'services';
  return providerDetailHref(provider, {
    tab,
    account,
    capability,
    manage: tab === 'accounts' ? '1' : undefined,
    returnTo,
  });
}
