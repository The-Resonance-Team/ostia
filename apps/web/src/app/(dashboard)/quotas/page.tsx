import { Suspense } from 'react';
import { QuotasRedirect } from '@/features/analytics/redirects';

export default function LegacyQuotasPage() {
  return (
    <Suspense fallback={null}>
      <QuotasRedirect />
    </Suspense>
  );
}
