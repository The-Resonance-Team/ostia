import type { CreditUsage } from 'firecrawl';

/**
 * The Firecrawl credit answer, parsed once for both consumers.
 *
 * The search adapter maps its raw HTTP body to it; the quota collector maps
 * the SDK's CreditUsage to it. The adapter displays headroom from it, and the
 * collector decides whether it verifies the free plan and a live window.
 */
export type FirecrawlCreditUsage = {
  readonly remainingCredits?: number;
  readonly planCredits?: number;
  readonly billingPeriodStart?: string | null;
  readonly billingPeriodEnd?: string | null;
};

export type FirecrawlAllowance = {
  readonly limit: number;
  readonly used: number;
  /** Billing period bounds, when the answer carries readable dates. */
  readonly start?: number;
  readonly end?: number;
};

/** Parse one credit answer; undefined when it carries no usable counter. */
export function firecrawlAllowance(
  usage: FirecrawlCreditUsage | CreditUsage | null | undefined,
): FirecrawlAllowance | undefined {
  const limit = usage?.planCredits;
  const balance = usage?.remainingCredits;
  if (
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(balance) ||
    limit! <= 0 ||
    balance! < 0 ||
    balance! > limit!
  )
    return undefined;
  const start = Date.parse(usage?.billingPeriodStart ?? '');
  const end = Date.parse(usage?.billingPeriodEnd ?? '');
  return {
    limit: limit!,
    used: limit! - balance!,
    ...(Number.isFinite(start) ? { start } : {}),
    ...(Number.isFinite(end) ? { end } : {}),
  };
}
