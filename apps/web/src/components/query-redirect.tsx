'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

/**
 * The dashboard is a static export in production, so Next.js redirects are
 * not available: the route stays and forwards to `href` on the client, with a
 * link for when JavaScript is off. Callers pass the query they want to keep.
 */
export function QueryRedirect({
  href,
  label,
  preserveHash = false,
}: {
  href: string;
  label: string;
  preserveHash?: boolean;
}) {
  const router = useRouter();
  useEffect(
    () => router.replace(preserveHash ? href + window.location.hash : href),
    [router, href, preserveHash],
  );
  return (
    <Link href={href} className="m-6 underline">
      {label}
    </Link>
  );
}
