import { ControlHeader, PageHeading } from '@/components/control-page';
import { SentryWorkspace } from '@/components/sentry';
import { Main } from '@/components/layout/main';

/**
 * The Sentry workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function SentryPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Sentry" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Sentry"
          description="Projects across organizations, organization scope and the bounded credential verify."
        />
        <SentryWorkspace account={account} />
      </Main>
    </>
  );
}
