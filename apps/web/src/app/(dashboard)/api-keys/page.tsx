import { Suspense } from 'react';
import { AccessKeysRedirect } from '@/features/access-keys/legacy-redirect';

export default function ApiKeysPage() {
  return (
    <Suspense fallback={null}>
      <AccessKeysRedirect />
    </Suspense>
  );
}
