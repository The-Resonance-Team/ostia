import { Suspense } from 'react';
import { AnalyticsRedirect } from '@/features/analytics/redirects';

export default function AnalyticsPage() {
  return (
    <Suspense fallback={null}>
      <AnalyticsRedirect />
    </Suspense>
  );
}
