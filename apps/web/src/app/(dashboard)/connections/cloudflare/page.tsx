import { CloudflareWorkspace } from '@/components/cloudflare';

/** The Cloudflare workspace: Accounts, API tokens, Services and Products. */
export default async function CloudflarePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { tab } = await searchParams;
  const initialTab =
    tab === 'tokens' || tab === 'services' || tab === 'products' ? tab : 'accounts';
  return <CloudflareWorkspace initialTab={initialTab} />;
}
