import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { NeonWorkspace } from '@/components/neon';

/**
 * The Neon workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function NeonPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Neon" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Neon"
          description="Projects, organization scope and the bounded credential verify."
        />
        <NeonWorkspace account={account} />
      </Main>
    </>
  );
}
