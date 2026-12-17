import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { AtlasWorkspace } from '@/components/mongodb-atlas';

/**
 * The MongoDB Atlas workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function MongoDBAtlasPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader
        section="MongoDB Atlas"
        trail={[{ label: 'Connections', href: '/connections' }]}
      />
      <Main className="space-y-6">
        <PageHeading
          title="MongoDB Atlas"
          description="Projects, clusters and the Digest credential verify."
        />
        <AtlasWorkspace account={account} />
      </Main>
    </>
  );
}
