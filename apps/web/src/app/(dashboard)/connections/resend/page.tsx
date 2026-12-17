import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { ResendWorkspace } from '@/components/resend';

/**
 * The Resend workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function ResendPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Resend" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Resend"
          description="Sending domains, the measured daily and monthly email windows and the balanced Flow gate."
        />
        <ResendWorkspace account={account} />
      </Main>
    </>
  );
}
