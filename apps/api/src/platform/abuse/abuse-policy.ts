/**
 * Abuse limits, versioned in code like Provider quota policy (ADR 0013).
 *
 * A limit is a property of the deployment, not of stored data: an operator
 * changes it through review, never through a request. The key is the
 * operation name the admission path uses, and each rule limits the same
 * operation per user and per Workspace over one fixed window.
 */
export type AbuseRule = {
  /** Attempts one user may make in the window; omitted means unlimited. */
  readonly perUser?: number;
  /** Attempts one Workspace may make in the window; omitted means unlimited. */
  readonly perWorkspace?: number;
  readonly windowSeconds: number;
};

export const ABUSE_LIMITS = {
  'account.export': { perUser: 5, perWorkspace: 5, windowSeconds: 60 * 60 },
  'account.delete': { perUser: 3, perWorkspace: 3, windowSeconds: 60 * 60 },
  'beta.invite.create': { perUser: 60, windowSeconds: 60 * 60 },
  'beta.invite.list': { perUser: 120, windowSeconds: 60 * 60 },
  'beta.invite.revoke': { perUser: 60, windowSeconds: 60 * 60 },
  'beta.provision': { perUser: 30, windowSeconds: 60 * 60 },
  'beta.purge': { perUser: 10, windowSeconds: 60 * 60 },
} as const satisfies Record<string, AbuseRule>;

export type AbuseOperation = keyof typeof ABUSE_LIMITS;

/** One row of the operator-facing limit table. */
export type AbuseLimitRow = {
  readonly operation: AbuseOperation;
  readonly perUser: number | null;
  readonly perWorkspace: number | null;
  readonly windowSeconds: number;
};

export const ABUSE_LIMIT_TABLE: readonly AbuseLimitRow[] = Object.entries(ABUSE_LIMITS).map(
  ([operation, rule]) => ({
    operation: operation as AbuseOperation,
    perUser: 'perUser' in rule ? rule.perUser : null,
    perWorkspace: 'perWorkspace' in rule ? rule.perWorkspace : null,
    windowSeconds: rule.windowSeconds,
  }),
);

export function abuseRule(operation: string): AbuseRule | undefined {
  return (ABUSE_LIMITS as Record<string, AbuseRule>)[operation];
}

/**
 * The start of the fixed window containing `now`: windows are aligned to the
 * epoch so every process computes the same boundary without shared state.
 */
export function windowStart(nowMs: number, windowSeconds: number): number {
  const size = windowSeconds * 1000;
  return Math.floor(nowMs / size) * size;
}

/** Whole seconds until the current window ends (at least one). */
export function retryAfterSeconds(nowMs: number, windowSeconds: number): number {
  const size = windowSeconds * 1000;
  return Math.max(1, Math.ceil((windowStart(nowMs, windowSeconds) + size - nowMs) / 1000));
}
