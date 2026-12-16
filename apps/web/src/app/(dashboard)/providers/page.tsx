import { Suspense } from 'react';
import { ProvidersRedirect } from '@/features/connections/legacy-redirect';

export default function LegacyProvidersPage() {
  return (
    <Suspense fallback={null}>
      <ProvidersRedirect />
    </Suspense>
  );
}
