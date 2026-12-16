import { Suspense } from 'react';
import { ServicesRedirect } from '@/features/connections/legacy-redirect';

export default function LegacyServicesPage() {
  return (
    <Suspense fallback={null}>
      <ServicesRedirect />
    </Suspense>
  );
}
