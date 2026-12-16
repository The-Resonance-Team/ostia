'use client';

import { Suspense, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { credentialsScopeHref } from '@/lib/control-links';

/** Legacy Credentials route: forwards its scope to the Connections screen. */
export default function LegacyCredentialsPage() {
  return (
    <Suspense fallback={null}>
      <LegacyCredentials />
    </Suspense>
  );
}

function LegacyCredentials() {
  const params = useSearchParams();
  const router = useRouter();
  const scope = {
    provider: params.get('provider') ?? undefined,
    account: params.get('account') ?? undefined,
    capability: params.get('capability') ?? undefined,
  };
  const href = credentialsScopeHref(scope);
  useEffect(() => router.replace(href), [router, href]);
  return (
    <Link href={href} className="m-6 underline">
      Open Connections
    </Link>
  );
}
