import { notFound } from 'next/navigation';
import { PROVIDER_NAMES } from '@ostia/contracts';
import { ProviderDetail } from '@/features/connections/providers/detail';
import { isProviderDisabled } from '@/lib/provider-availability';

/**
 * One Provider's Accounts, Services and token tabs; the name must be a known
 * Provider that this deployment serves. A temporarily disabled Provider keeps
 * its components but renders the not-found page here.
 */
export default async function ProviderPage({
  params,
}: {
  params: Promise<{ provider_name: string }>;
}) {
  const { provider_name } = await params;
  const provider = PROVIDER_NAMES.find((name) => name === provider_name);
  if (!provider || isProviderDisabled(provider)) notFound();
  return <ProviderDetail providerName={provider} />;
}
