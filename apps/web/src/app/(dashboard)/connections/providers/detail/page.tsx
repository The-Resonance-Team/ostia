import { Suspense } from 'react';
import { ProviderDetailRedirect } from '@/features/connections/legacy-redirect';

export default function ProviderDetailPage() {
  return (
    <Suspense fallback={null}>
      <ProviderDetailRedirect />
    </Suspense>
  );
}
