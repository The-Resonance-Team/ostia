'use client';

import Link from 'next/link';
import type { Provider, QuotaReport } from '@/lib/control-api';
import { QuotaBar } from '@/components/quota-bar';
import { scopedHref } from '@/lib/control-links';
import { capabilityLabel } from '@/lib/operations-display';
import { serviceProduct } from '@/lib/service-catalog';

/** Per-service allowance for one Account, with the pages that explain it. */
export function QuotaSection({
  provider,
  account,
  quotas,
  open = false,
  highlightCapability,
}: {
  provider: Provider;
  account: string;
  quotas: QuotaReport[];
  open?: boolean;
  highlightCapability?: string;
}) {
  return (
    <details className="rounded-md border" open={open}>
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium">
        Allowance by service
      </summary>
      <ul className="divide-y">
        {provider.capabilities.map((capability) => {
          const report = quotas.find((entry) => entry.capability === capability);
          return (
            <li
              key={capability}
              className={
                capability === highlightCapability
                  ? 'bg-accent/45 space-y-2 px-3 py-2.5'
                  : 'space-y-2 px-3 py-2.5'
              }
            >
              <QuotaBar
                report={report}
                label={`${serviceProduct(provider.name, capability).name} · ${capabilityLabel(capability)}`}
              />
              <div className="flex flex-wrap gap-3 text-xs">
                <Link
                  className="underline"
                  href={scopedHref('/analytics/quotas', {
                    provider: provider.name,
                    account,
                    capability,
                  })}
                >
                  Quota history
                </Link>
                <Link
                  className="underline"
                  href={scopedHref('/inventory', {
                    provider: provider.name,
                    account,
                    capability,
                  })}
                >
                  Resources
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
