import Link from 'next/link';
import { connectionReason, hasUnavailableRead } from '@/lib/connection-status';
import { credentialsScopeHref } from '@/lib/control-links';
import { serviceProduct } from '@/lib/service-catalog';
import type { Connection } from './model';

export function UnavailableServices({ connections }: { connections: readonly Connection[] }) {
  const grouped = new Map<string, Connection[]>();
  for (const entry of connections.filter(hasUnavailableRead)) {
    const reason = connectionReason(entry);
    const existing = grouped.get(reason);
    if (existing) existing.push(entry);
    else grouped.set(reason, [entry]);
  }
  if (grouped.size === 0) return null;
  return (
    <ul aria-label="Unavailable services" className="space-y-2 text-sm">
      {[...grouped].map(([reason, entries]) => (
        <li key={reason} className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {entries.map((entry) => (
              <Link
                key={entry.capability}
                href={credentialsScopeHref(entry)}
                className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs font-medium hover:bg-muted hover:underline"
              >
                {serviceProduct(entry.provider, entry.capability).name}
              </Link>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">{reason}</p>
        </li>
      ))}
    </ul>
  );
}
