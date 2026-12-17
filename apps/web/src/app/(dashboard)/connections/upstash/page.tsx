import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { UpstashWorkspace } from '@/components/upstash';

/**
 * The Upstash workspace: management and data credentials, services and
 * bandwidth. `?account=` selects the Account the panels read.
 */
export default async function UpstashPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Upstash" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Upstash"
          description="Management and data credentials, Redis, QStash, Vector and bandwidth."
        />
        <UpstashWorkspace account={account} />
      </Main>
    </>
  );
}
