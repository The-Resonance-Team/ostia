'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { ProviderLogo } from '@/components/provider-logo';
import { StatusPill } from '@/components/status-pill';
import type { Provider } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';
import {
  capabilityLabel,
  LOW_HEADROOM_THRESHOLD,
  percentLabel,
  providerLabel,
  scopeReasonInfo,
} from '@/lib/operations-display';
import type { HeadroomSummary, ServiceOperation, ServiceRow } from '../model';

const STACKED = 5;
/** Compact logo width and how much of it the next one covers. */
const LOGO = 24;
const OVERLAP = 10;
/** The +N frame is narrower than a logo once its negative margin applies. */
const MORE = 18;

const providerAriaLabel = (provider: Provider) =>
  `${providerLabel(provider.name)}${provider.configured ? '' : ' (not configured)'}`;

/**
 * Up to five Provider logos stacked with a 40% overlap and a +N frame; hovering
 * or focusing the stack spreads it out and reveals the rest.
 *
 * The stack is absolutely positioned inside a fixed-size box so expanding one
 * row never reflows the table column. Each item keeps an opaque background and
 * only the logo itself fades, so a faded logo never lets the one below show
 * through, and the +N frame sits above every logo.
 */
export function ProviderIcons({ providers }: { providers: Provider[] }) {
  const stacked = Math.min(providers.length, STACKED);
  const width =
    stacked * LOGO - Math.max(stacked - 1, 0) * OVERLAP + (providers.length > STACKED ? MORE : 0);
  return (
    <div className="relative h-6" style={{ width }}>
      <ul
        tabIndex={0}
        aria-label={`Providers: ${providers.map((provider) => providerAriaLabel(provider)).join(', ')}`}
        className="group/providers absolute inset-y-0 left-0 z-10 flex w-max items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {providers.map((provider, index) => (
          <li
            key={provider.name}
            style={{ zIndex: index + 1 }}
            className={`bg-card relative rounded-md ${
              index > 0
                ? '-ms-2.5 transition-[margin] group-hover/providers:ms-0 group-focus-within/providers:ms-0'
                : ''
            } ${index >= STACKED ? 'hidden group-hover/providers:block group-focus-within/providers:block' : ''}`}
          >
            <span
              role="img"
              aria-label={providerAriaLabel(provider)}
              title={providerAriaLabel(provider)}
              className="flex"
            >
              <span className={`flex ${provider.configured ? '' : 'opacity-40'}`}>
                <ProviderLogo provider={provider.name} compact />
              </span>
            </span>
          </li>
        ))}
        {providers.length > STACKED && (
          <li
            aria-label={`${providers.length - STACKED} more providers`}
            style={{ zIndex: providers.length + 1 }}
            className="bg-card text-muted-foreground relative -ms-2.5 flex h-6 items-center rounded-md border px-1.5 text-[11px] font-medium group-hover/providers:hidden group-focus-within/providers:hidden"
          >
            +{providers.length - STACKED}
          </li>
        )}
      </ul>
    </div>
  );
}

export function HeadroomCell({
  summary,
  align = 'start',
}: {
  summary: HeadroomSummary;
  align?: 'start' | 'end';
}) {
  const alignment = align === 'end' ? 'text-end items-end' : 'items-start';
  if (summary.state === 'measured') {
    const tone =
      summary.percent <= 0
        ? 'text-status-danger'
        : summary.percent < LOW_HEADROOM_THRESHOLD
          ? 'text-status-warning'
          : 'text-status-good';
    const label =
      summary.percent <= 0
        ? 'Exhausted'
        : summary.percent < LOW_HEADROOM_THRESHOLD
          ? 'Low'
          : 'Available';
    return (
      <div className={`flex min-w-0 flex-col gap-0.5 ${alignment}`}>
        <p className="flex items-baseline gap-1.5">
          <span className={`font-medium tabular-nums ${tone}`}>
            {percentLabel(summary.percent)}
          </span>
          <span className="text-muted-foreground text-[11px]">{label}</span>
        </p>
        <p className="text-muted-foreground max-w-44 truncate text-xs">
          {providerLabel(summary.provider)} · {summary.account}
        </p>
      </div>
    );
  }
  if (summary.state === 'unmeasured') {
    return (
      <div className={`flex flex-col gap-0.5 ${alignment}`}>
        <p className="font-medium">Unmeasured</p>
        <p className="text-muted-foreground text-xs">
          {summary.count} quotas without a measurement
        </p>
      </div>
    );
  }
  return <span className="text-muted-foreground text-sm">No report</span>;
}

export function BlockedOperations({ blocked }: { blocked: ServiceOperation[] }) {
  if (!blocked.length) return <span className="text-muted-foreground text-sm">—</span>;
  return (
    <ul className="flex flex-wrap gap-1" aria-label="Blocked operations">
      {blocked.map((item) => (
        <li key={item.operation} title={scopeReasonInfo[item.reason].label}>
          <StatusPill tone={scopeReasonInfo[item.reason].tone}>{item.operation}</StatusPill>
        </li>
      ))}
    </ul>
  );
}

export function AnalyticsLink({ capability }: { capability: ServiceRow['capability'] }) {
  return (
    <Link
      href={scopedHref('/analytics/quotas', { capability })}
      aria-label={`Open analytics for ${capabilityLabel(capability)}`}
      className="text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline"
    >
      Analytics
      <ArrowUpRight className="size-3" aria-hidden />
    </Link>
  );
}
