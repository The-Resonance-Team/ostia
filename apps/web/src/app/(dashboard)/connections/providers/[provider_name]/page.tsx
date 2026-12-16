import { notFound } from 'next/navigation';
import { PROVIDER_NAMES } from '@ostia/contracts';
import { ProviderDetail } from '@/features/connections/providers/detail';

/** One Provider's Accounts, Services and token tabs; the name must be a known Provider. */
export default async function ProviderPage({
  params,
}: {
  params: Promise<{ provider_name: string }>;
}) {
  const { provider_name } = await params;
  const provider = PROVIDER_NAMES.find((name) => name === provider_name);
  if (!provider) notFound();
  return <ProviderDetail providerName={provider} />;
}
