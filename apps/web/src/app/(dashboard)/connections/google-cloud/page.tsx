import { ControlHeader, PageHeading } from '@/components/control-page';
import { GoogleCloudWorkspace } from '@/components/google-cloud';
import { Main } from '@/components/layout/main';

/**
 * The Google Cloud workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function GoogleCloudPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader
        section="Google Cloud"
        trail={[{ label: 'Connections', href: '/connections' }]}
      />
      <Main className="space-y-6">
        <PageHeading
          title="Google Cloud"
          description="Cloud Asset Inventory, project or organization scope and the bounded credential verify."
        />
        <GoogleCloudWorkspace account={account} />
      </Main>
    </>
  );
}
