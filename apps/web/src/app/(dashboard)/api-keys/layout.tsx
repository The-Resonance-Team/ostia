import { Suspense } from 'react';
import { ApiLoadingState } from '@/components/api-state';
import { ControlHeader } from '@/components/control-page';
import { Main } from '@/components/layout/main';

/** API Keys screens share one header and content region. */
export default function ApiKeysLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ControlHeader section="API Keys" />
      <Main className="space-y-5">
        <Suspense fallback={<ApiLoadingState label="Loading API Keys" />}>{children}</Suspense>
      </Main>
    </>
  );
}
