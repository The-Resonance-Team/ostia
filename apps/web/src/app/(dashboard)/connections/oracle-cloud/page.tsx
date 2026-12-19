import { notFound } from 'next/navigation';
import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { OracleCloudWorkspaceLayout } from '@/components/oracle-cloud';
import { isProviderDisabled } from '@/lib/provider-availability';

/**
 * The Oracle Cloud workspace: connect, defaults and per-Service scope.
 * `?account=` selects the Account whose scope is shown.
 *
 * Oracle Cloud is temporarily disabled
 * (docs/architecture/module-boundaries.md), so the route is not served while
 * the workspace components stay in the repository for re-enabling.
 */
export default async function OracleCloudPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  if (isProviderDisabled('oracle-cloud')) notFound();
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader
        section="Oracle Cloud"
        trail={[{ label: 'Connections', href: '/connections' }]}
      />
      <Main className="space-y-6">
        <PageHeading
          title="Oracle Cloud"
          description="Signing principals, resource scope and inventory per Account."
        />
        <OracleCloudWorkspaceLayout account={account} />
      </Main>
    </>
  );
}
