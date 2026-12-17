import { ControlHeader, PageHeading } from '@/components/control-page';
import { VercelWorkspace } from '@/components/vercel';
import { Main } from '@/components/layout/main';

/**
 * The Vercel workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function VercelPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Vercel" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Vercel"
          description="Deployments, team and project scope and the bounded credential verify."
        />
        <VercelWorkspace account={account} />
      </Main>
    </>
  );
}
