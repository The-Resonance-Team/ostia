import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { TursoWorkspace } from '@/components/turso';

/**
 * The Turso workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function TursoPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Turso" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Turso"
          description="Organization databases and the measured database allowance."
        />
        <TursoWorkspace account={account} />
      </Main>
    </>
  );
}
