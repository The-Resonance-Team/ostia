import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { Context7Workspace } from '@/components/context7';

/**
 * The Context7 workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function Context7Page({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Context7" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Context7"
          description="Teamspaces, the shared allowance ledger and the balanced documentation grant."
        />
        <Context7Workspace account={account} />
      </Main>
    </>
  );
}
