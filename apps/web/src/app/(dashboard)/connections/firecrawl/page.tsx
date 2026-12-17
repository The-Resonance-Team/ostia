import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { FirecrawlWorkspace } from '@/components/firecrawl';

/**
 * The Firecrawl workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function FirecrawlPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Firecrawl" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Firecrawl"
          description="Team credits, the conservative credit pool and the balanced web search grant."
        />
        <FirecrawlWorkspace account={account} />
      </Main>
    </>
  );
}
