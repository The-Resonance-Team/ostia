import { ControlHeader, PageHeading } from '@/components/control-page';
import { GrafanaCloudWorkspace } from '@/components/grafana-cloud';
import { Main } from '@/components/layout/main';

/**
 * The Grafana Cloud workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function GrafanaCloudPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader
        section="Grafana Cloud"
        trail={[{ label: 'Connections', href: '/connections' }]}
      />
      <Main className="space-y-6">
        <PageHeading
          title="Grafana Cloud"
          description="Organization stacks, organization scope and the bounded credential verify."
        />
        <GrafanaCloudWorkspace account={account} />
      </Main>
    </>
  );
}
