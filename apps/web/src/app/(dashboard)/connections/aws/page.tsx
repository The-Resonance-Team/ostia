import { ControlHeader, PageHeading } from '@/components/control-page';
import { AwsWorkspace } from '@/components/aws';
import { Main } from '@/components/layout/main';

/**
 * The AWS workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function AwsPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="AWS" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="AWS"
          description="Cloud Control resources, region scope and the bounded credential verify."
        />
        <AwsWorkspace account={account} />
      </Main>
    </>
  );
}
