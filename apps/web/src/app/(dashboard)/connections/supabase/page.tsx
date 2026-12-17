import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';
import { SupabaseWorkspace } from '@/components/supabase';

/**
 * The Supabase workspace: credentials and the provider-first panels.
 * `?account=` selects the Account the panels read.
 */
export default async function SupabasePage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const { account } = await searchParams;
  return (
    <>
      <ControlHeader section="Supabase" trail={[{ label: 'Connections', href: '/connections' }]} />
      <Main className="space-y-6">
        <PageHeading
          title="Supabase"
          description="Projects, storage buckets, edge functions and the bucket action."
        />
        <SupabaseWorkspace account={account} />
      </Main>
    </>
  );
}
