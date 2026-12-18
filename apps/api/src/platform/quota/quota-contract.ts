import type { AbuseOperation } from '../abuse/abuse-limits';

/**
 * The quota contract shared by every dispatch route.
 *
 * A Provider measures usage for one entitlement scope, one metric, one unit
 * and one window. Admission never trusts a number without that whole tuple:
 * the ledger identity is Workspace + scope + metric + window, and a snapshot
 * with a different unit or window is not evidence for this request.
 */

export const QUOTA_UNITS = ['requests', 'credits', 'tokens', 'bytes', 'emails', 'usd'] as const;
export type QuotaUnit = (typeof QUOTA_UNITS)[number];

export function isQuotaUnit(value: unknown): value is QuotaUnit {
  return typeof value === 'string' && (QUOTA_UNITS as readonly string[]).includes(value);
}

/**
 * The measurement window of a snapshot.
 *
 * fixed    - a calendar/billing window with both ends known.
 * rolling  - the Provider looks back a duration from "now".
 * lifetime - a free allowance that never resets.
 */
export type QuotaWindow =
  | { readonly kind: 'fixed'; readonly startsAt: string; readonly endsAt: string }
  | { readonly kind: 'rolling'; readonly durationSeconds: number }
  | { readonly kind: 'lifetime' };

/** The canonical ledger key of a window; equal keys mean comparable counters. */
export function windowKey(window: QuotaWindow): string {
  switch (window.kind) {
    case 'fixed':
      return `fixed:${iso(window.startsAt)}..${iso(window.endsAt)}`;
    case 'rolling':
      return `rolling:${window.durationSeconds}`;
    case 'lifetime':
      return 'lifetime';
  }
}

function iso(value: string): string {
  return new Date(value).toISOString();
}

/** True when two windows describe the same measurement period. */
export function sameWindow(a: QuotaWindow, b: QuotaWindow): boolean {
  return windowKey(a) === windowKey(b);
}

export function isQuotaWindow(value: unknown): value is QuotaWindow {
  if (typeof value !== 'object' || value === null) return false;
  const window = value as Record<string, unknown>;
  if (window.kind === 'lifetime') return true;
  if (window.kind === 'rolling')
    return (
      typeof window.durationSeconds === 'number' &&
      Number.isSafeInteger(window.durationSeconds) &&
      window.durationSeconds > 0
    );
  if (window.kind === 'fixed')
    return (
      typeof window.startsAt === 'string' &&
      typeof window.endsAt === 'string' &&
      Number.isFinite(Date.parse(window.startsAt)) &&
      Number.isFinite(Date.parse(window.endsAt)) &&
      Date.parse(window.endsAt) > Date.parse(window.startsAt)
    );
  return false;
}

/** What one Provider measurement covers. */
export type QuotaScope = {
  readonly workspaceId: string;
  /** Stable entitlement identity; accounts sharing it share one ledger. */
  readonly scope: string;
  readonly metric: string;
};

/** Provider-measured evidence of allowance and usage at measurement time. */
export type QuotaSnapshot = QuotaScope & {
  readonly unit: QuotaUnit;
  readonly window: QuotaWindow;
  readonly limit: number;
  readonly used: number;
  /** When the Provider measured it. */
  readonly observedAt: string;
  /** After this instant the evidence is stale and admission fails closed. */
  readonly expiresAt: string;
  readonly source: string;
  /** Evidence revision; the same revision is stored once. */
  readonly revision: string;
};

/** A clock skew allowance when comparing an observation with the local clock. */
export const SNAPSHOT_CLOCK_SKEW_MS = 60_000;

/**
 * Freshness: observed not in the future (beyond clock skew) and not past its
 * expiry. Missing or unparsable timestamps are stale.
 */
export function isFresh(snapshot: QuotaSnapshot, now = Date.now()): boolean {
  const observed = Date.parse(snapshot.observedAt);
  const expires = Date.parse(snapshot.expiresAt);
  return (
    Number.isFinite(observed) &&
    Number.isFinite(expires) &&
    observed <= now + SNAPSHOT_CLOCK_SKEW_MS &&
    now < expires
  );
}

/** What a route asks admission for. */
export type QuotaAdmissionRequest = {
  readonly workspaceId: string;
  readonly scope: string;
  readonly metric: string;
  readonly unit: QuotaUnit;
  readonly window: QuotaWindow;
  /** Units this attempt needs; a positive safe integer. */
  readonly amount: number;
  /** Idempotency key of the attempt. */
  readonly attemptId: string;
  /** A pinned route is not exempt from admission; it is only explained. */
  readonly pinned?: boolean;
  /** Abuse-limit bucket; defaults to the admission operation itself. */
  readonly operation?: AbuseOperation;
  /** Injectable clock for tests. */
  readonly now?: number;
};

/**
 * Why an admission was allowed or denied.
 *
 * allowed            - a reservation was created (or replayed for the attempt).
 * abuse-limit        - the caller or Workspace exceeded its operation budget.
 * missing-evidence   - no snapshot for the identity.
 * stale-evidence     - a snapshot exists but is expired.
 * unit-mismatch      - the snapshot measures a different unit.
 * window-mismatch    - the snapshot measures a different window.
 * invalid-amount     - amount is not a positive safe integer.
 * insufficient       - the guarded counter update refused: no headroom.
 * attempt-conflict   - the attempt id was used with another amount.
 * attempt-settled    - the attempt was already confirmed or released.
 */
export type AdmissionReason =
  | 'allowed'
  | 'abuse-limit'
  | 'missing-evidence'
  | 'stale-evidence'
  | 'unit-mismatch'
  | 'window-mismatch'
  | 'invalid-amount'
  | 'insufficient'
  | 'attempt-conflict'
  | 'attempt-settled';

/** The evidence and counters behind one decision; never a secret. */
export type AdmissionExplanation = {
  readonly attemptId: string;
  readonly scope: string;
  readonly metric: string;
  readonly windowKey: string;
  readonly unit: string;
  readonly requested: number;
  readonly pinned: boolean;
  readonly allowed: boolean;
  readonly reason: AdmissionReason;
  readonly snapshot?: {
    readonly id: string;
    readonly observedAt: string;
    readonly expiresAt: string;
    readonly source: string;
    readonly revision: string;
    readonly limit: number;
    readonly used: number;
  };
  readonly remainingBefore?: number;
  readonly remainingAfter?: number;
  readonly counterVersion?: number;
  readonly reservationId?: string;
  readonly detail?: Record<string, unknown>;
};

export type QuotaAdmissionDecision = {
  readonly allowed: boolean;
  readonly reason: AdmissionReason;
  readonly attemptId: string;
  readonly reservationId?: string;
  readonly explanation: AdmissionExplanation;
  /** True when the same attempt id was answered from the recorded decision. */
  readonly replayed?: boolean;
};

/** The settlement of a reservation after dispatch. */
export type QuotaSettlement =
  | { readonly status: 'confirmed'; readonly actual: number; readonly replayed: boolean }
  | { readonly status: 'released'; readonly replayed: boolean }
  | { readonly status: 'ambiguous'; readonly held: true; readonly replayed: boolean }
  | { readonly status: 'conflict'; readonly existing: 'confirmed' | 'released' }
  | { readonly status: 'unknown' };

export function remaining(limit: number, used: number, reserved: number): number {
  return Math.max(0, limit - used - reserved);
}
