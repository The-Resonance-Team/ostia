import { Suspense } from 'react';
import { ApiLoadingState } from '@/components/api-state';
import { LegacyFlowsRedirect } from '@/features/access-keys/legacy-redirect';

export default function LegacyFlowsPage() {
  return (
    <Suspense fallback={<ApiLoadingState label="Opening API Keys" />}>
      <LegacyFlowsRedirect />
    </Suspense>
  );
}
