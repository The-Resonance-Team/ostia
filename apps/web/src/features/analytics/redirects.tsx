'use client';

import { useSearchParams } from 'next/navigation';
import { QueryRedirect } from '@/components/query-redirect';
import { analyticsTarget, quotasTarget } from './redirect-target';

/** /analytics forwards to Quotas, or to History when its query is history-only. */
export function AnalyticsRedirect() {
  const params = useSearchParams();
  return <QueryRedirect href={analyticsTarget(params)} label="Open Analytics" />;
}

/** /quotas forwards to its new home under Analytics, query intact. */
export function QuotasRedirect() {
  const params = useSearchParams();
  return <QueryRedirect href={quotasTarget(params)} label="Open Quotas" />;
}
