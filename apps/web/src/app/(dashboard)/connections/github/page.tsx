import { ControlHeader, PageHeading } from '@/components/control-page';
import { GithubWorkspace } from '@/components/github';
import { Main } from '@/components/layout/main';

/**
 * The GitHub workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function GithubPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="GitHub" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="GitHub"
          description="Actions workflows, organization and repository scope and the bounded access check."
        />
        <GithubWorkspace account={account} />
      </Main>
    </>
  );
}
