import type { FirecrawlCreditReport, FirecrawlCreditUsage } from '@ostia/contracts';
import {
  FirecrawlApiError,
  firecrawlStatusKind,
  type FirecrawlFailureKind,
} from '../connection/errors';

/** The free plan's credits, as the reviewed allowance rule states them. */
export const FIRECRAWL_FREE_PLAN_CREDITS = 1_000;

/** A billing period longer than this is not the documented monthly window. */
export const FIRECRAWL_MAX_BILLING_PERIOD_MS = 32 * 86_400_000;

/** How long one credit answer stays usable without a new one. */
export const FIRECRAWL_STALE_AFTER_MS = 30 * 60_000;

export const FIRECRAWL_CREDIT_SOURCE =
  'https://docs.firecrawl.dev/api-reference/endpoint/credit-usage';

export type FirecrawlAllowance = {
  readonly limit: number;
  readonly used: number;
  readonly start?: number;
  readonly end?: number;
};

/** Parse one credit answer; undefined when it carries no usable counter. */
export function firecrawlAllowance(
  usage: FirecrawlCreditUsage | null | undefined,
): FirecrawlAllowance | undefined {
  const limit = usage?.planCredits;
  const balance = usage?.remainingCredits;
  if (
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(balance) ||
    limit === undefined ||
    balance === undefined ||
    limit <= 0 ||
    balance < 0 ||
    balance > limit
  )
    return undefined;
  const start = Date.parse(usage?.billingPeriodStart ?? '');
  const end = Date.parse(usage?.billingPeriodEnd ?? '');
  return {
    limit,
    used: limit - balance,
    ...(Number.isFinite(start) ? { start } : {}),
    ...(Number.isFinite(end) ? { end } : {}),
  };
}

/** One verified free-plan credit measurement. */
export type FirecrawlCreditMeasurement = {
  readonly metric: 'credits';
  readonly unit: 'credits';
  readonly limit: number;
  readonly used: number;
  readonly window: { readonly kind: 'month'; readonly startsAt: string; readonly endsAt: string };
  readonly source: string;
  readonly cutoff: number;
  readonly expiresAt: number;
};

/** Why a credit answer is not a verified free-plan measurement. */
export function firecrawlUnmeasuredReason(usage: FirecrawlCreditUsage | null | undefined): string {
  const allowance = firecrawlAllowance(usage);
  if (!allowance) return 'Firecrawl returned no usable credit counter.';
  if (allowance.limit !== FIRECRAWL_FREE_PLAN_CREDITS)
    return 'The Firecrawl plan is not the verified free plan.';
  if (allowance.start === undefined || allowance.end === undefined)
    return 'The Firecrawl billing period is unreadable.';
  if (allowance.end - allowance.start > FIRECRAWL_MAX_BILLING_PERIOD_MS)
    return 'The Firecrawl billing period is longer than a month.';
  return 'The Firecrawl billing period is not live.';
}

/**
 * Verify Firecrawl's free credit allowance inside a live billing period.
 *
 * A measurement is only evidence when the plan is the documented 1,000 free
 * credits and the cutoff falls inside a readable, at-most-monthly period.
 */
export function firecrawlEvidence(
  usage: FirecrawlCreditUsage | null | undefined,
  cutoff: number,
): FirecrawlCreditMeasurement | undefined {
  const allowance = firecrawlAllowance(usage);
  if (
    !allowance ||
    allowance.limit !== FIRECRAWL_FREE_PLAN_CREDITS ||
    allowance.start === undefined ||
    allowance.end === undefined ||
    !(allowance.start <= cutoff && cutoff < allowance.end) ||
    allowance.end - allowance.start > FIRECRAWL_MAX_BILLING_PERIOD_MS
  )
    return undefined;
  return {
    metric: 'credits',
    unit: 'credits',
    limit: allowance.limit,
    used: allowance.used,
    window: {
      kind: 'month',
      startsAt: new Date(allowance.start).toISOString(),
      endsAt: new Date(allowance.end).toISOString(),
    },
    source: FIRECRAWL_CREDIT_SOURCE,
    cutoff,
    expiresAt: Math.min(cutoff + FIRECRAWL_STALE_AFTER_MS, allowance.end),
  };
}

/** The percentage of the credit allowance left, or null when unmeasured. */
export function firecrawlHeadroom(
  measurement: FirecrawlCreditMeasurement | undefined,
): number | null {
  if (!measurement) return null;
  return Math.round(((measurement.limit - measurement.used) / measurement.limit) * 1_000) / 10;
}

/** One Account's credit report: a verified measurement or an explained gap. */
export function firecrawlCreditReport(
  account: string,
  usage: FirecrawlCreditUsage | null | undefined,
  cutoff: number,
): FirecrawlCreditReport {
  const measurement = firecrawlEvidence(usage, cutoff);
  if (!measurement)
    return {
      account,
      measured: false,
      plan: 'unknown',
      limitCredits: null,
      usedCredits: null,
      remainingCredits: null,
      headroomPercent: null,
      window: null,
      reason: firecrawlUnmeasuredReason(usage),
      collectedAt: new Date(cutoff).toISOString(),
    };
  return {
    account,
    measured: true,
    plan: 'free',
    limitCredits: measurement.limit,
    usedCredits: measurement.used,
    remainingCredits: measurement.limit - measurement.used,
    headroomPercent: firecrawlHeadroom(measurement),
    window: { startsAt: measurement.window.startsAt, endsAt: measurement.window.endsAt },
    collectedAt: new Date(cutoff).toISOString(),
  };
}

/** Read one credit answer from Firecrawl's REST endpoint. */
export async function readFirecrawlCreditUsage(options: {
  readonly apiKey: string;
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
}): Promise<FirecrawlCreditUsage> {
  let response: Response;
  try {
    response = await options.fetch('https://api.firecrawl.dev/v2/team/credit-usage', {
      headers: { authorization: `Bearer ${options.apiKey}` },
      signal: AbortSignal.timeout(options.timeoutMs ?? 8_000),
    });
  } catch (error) {
    throw firecrawlTransportError(error);
  }
  if (!response.ok)
    throw new FirecrawlApiError(
      firecrawlStatusKind(response.status),
      `Firecrawl credit usage failed with ${response.status}.`,
      { status: response.status },
    );
  const body = (await response.json().catch(() => undefined)) as
    { success?: boolean; data?: FirecrawlCreditUsage; error?: string } | undefined;
  if (body?.success === false || body?.data === undefined)
    throw new FirecrawlApiError(
      'upstream',
      `Firecrawl credit usage failed: ${body?.error || 'no credit usage information'}.`,
    );
  return body.data;
}

/** Classify a thrown fetch: a timeout is its own kind, anything else is network. */
export function firecrawlTransportError(error: unknown): FirecrawlApiError {
  const name = error instanceof Error ? error.name : '';
  const kind: FirecrawlFailureKind =
    name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
  return new FirecrawlApiError(
    kind,
    kind === 'timeout' ? 'Firecrawl timed out.' : 'Firecrawl could not be reached.',
    { cause: error },
  );
}
