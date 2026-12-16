'use client';

import Link from 'next/link';
import { PlugZap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { capabilityLabel, providerLabel } from '@/lib/operations-display';
import type { ConnectBanner } from './model';

/** Offers the Provider an operator can connect to unlock its services. */
export function ConnectProviderBanner({ banner, href }: { banner: ConnectBanner; href: string }) {
  const name = providerLabel(banner.provider);
  const services = banner.services.map(capabilityLabel);
  return (
    <section
      aria-label={`Connect ${name}`}
      className="bg-card flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-4 py-3"
    >
      <PlugZap className="text-primary size-4 shrink-0" aria-hidden />
      <div className="min-w-0 grow">
        <p className="text-sm font-medium">Connect {name}</p>
        <p className="text-muted-foreground truncate text-xs" title={services.join(', ')}>
          {banner.services.length} {banner.services.length === 1 ? 'service' : 'services'} can use
          it once an account is connected: {services.join(', ')}.
        </p>
      </div>
      <Button size="sm" asChild>
        <Link href={href}>Connect account</Link>
      </Button>
    </section>
  );
}
