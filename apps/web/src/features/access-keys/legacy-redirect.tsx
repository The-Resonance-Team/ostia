'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { manageKeysHref, newKeyHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';

function Redirect({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return (
    <Link className="m-6 underline" href={href}>
      Open API Keys
    </Link>
  );
}

export function AccessKeysRedirect() {
  const params = useSearchParams();
  const issuanceParams = ['catalog', 'flow', 'type', 'account', 'bucket', 'jurisdiction'];
  const forIssuance = ['new', 'catalog', 'flow', 'type'].some((name) => params.has(name));
  const href = forIssuance
    ? scopedHref(
        newKeyHref,
        Object.fromEntries(issuanceParams.map((name) => [name, params.get(name)])),
      )
    : manageKeysHref;
  return <Redirect href={href} />;
}

export function LegacyFlowsRedirect() {
  const params = useSearchParams();
  return (
    <Redirect
      href={scopedHref(manageKeysHref, { flow: params.get('flow'), run: params.get('run') })}
    />
  );
}
