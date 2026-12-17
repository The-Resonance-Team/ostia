import { ControlHeader, PageHeading } from '@/components/control-page';
import { AzureWorkspace } from '@/components/azure';
import { Main } from '@/components/layout/main';

/**
 * The Azure workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function AzurePage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Azure" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Azure"
          description="ARM resources, tenant and subscription scope and the bounded credential verify."
        />
        <AzureWorkspace account={account} />
      </Main>
    </>
  );
}
