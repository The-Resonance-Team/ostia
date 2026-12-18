import type { SqlDatabase } from '../database';
import { abuseRule, retryAfterSeconds, windowStart, type AbuseOperation } from './abuse-policy';

/** The caller exceeded an abuse limit and may retry when the window ends. */
export class AbuseLimitExceededError extends Error {
  constructor(
    readonly operation: string,
    readonly retryAfterSeconds: number,
  ) {
    super(`Too many ${operation} attempts; retry after ${retryAfterSeconds}s`);
    this.name = 'AbuseLimitExceededError';
  }
}

export type AbuseCheck = {
  readonly subjectKind: 'user' | 'workspace';
  readonly subjectId: string;
  readonly limit: number;
  /** Count in this window, capped at the limit. */
  readonly count: number;
  readonly allowed: boolean;
};

export type AbuseDecision = {
  readonly allowed: boolean;
  readonly operation: string;
  readonly windowSeconds: number;
  readonly windowStart: string;
  readonly retryAfterSeconds: number;
  readonly checks: readonly AbuseCheck[];
};

type CounterRow = { count: number };

/**
 * Fixed-window abuse counters per user, Workspace and operation.
 *
 * Each check is one guarded upsert: a row is created at 1 or incremented only
 * while it is below its limit, so two concurrent attempts can never both take
 * the last slot. A denied attempt still counts (the counter stays at the
 * limit), and the decision names every check with its evidence. PostgreSQL is
 * the shared state, so the limit holds across API processes.
 */
export class AbuseLimiter {
  constructor(private readonly db: SqlDatabase) {}

  async admit(input: {
    operation: AbuseOperation;
    userId?: string;
    workspaceId?: string;
    now?: number;
  }): Promise<AbuseDecision> {
    const rule = abuseRule(input.operation);
    if (!rule) throw new Error(`Unknown abuse operation ${input.operation}`);
    const now = input.now ?? Date.now();
    const start = new Date(windowStart(now, rule.windowSeconds));
    const retryAfter = retryAfterSeconds(now, rule.windowSeconds);
    const checks: AbuseCheck[] = [];

    for (const [subjectKind, subjectId, limit] of [
      ['user', input.userId, rule.perUser],
      ['workspace', input.workspaceId, rule.perWorkspace],
    ] as const) {
      if (limit === undefined) continue;
      if (subjectId === undefined) continue;
      if (!Number.isSafeInteger(limit) || limit <= 0)
        throw new Error(`Abuse limit for ${input.operation} must be a positive integer`);
      const consumed = await this.consume({
        subjectKind,
        subjectId,
        operation: input.operation,
        windowStart: start.toISOString(),
        windowSeconds: rule.windowSeconds,
        limit,
      });
      checks.push({ subjectKind, subjectId, limit, ...consumed });
    }

    return {
      allowed: checks.every((check) => check.allowed),
      operation: input.operation,
      windowSeconds: rule.windowSeconds,
      windowStart: start.toISOString(),
      retryAfterSeconds: retryAfter,
      checks,
    };
  }

  /**
   * The guarded upsert. Returns the new count when the attempt fits, or the
   * limit when it does not (the row is not incremented past the limit).
   */
  private async consume(input: {
    subjectKind: 'user' | 'workspace';
    subjectId: string;
    operation: string;
    windowStart: string;
    windowSeconds: number;
    limit: number;
  }): Promise<{ count: number; allowed: boolean }> {
    const rows = await this.db.query<CounterRow>(
      `INSERT INTO abuse_limit_counters
         (subject_kind, subject_id, operation, window_start, window_seconds, count)
       VALUES ($1, $2, $3, $4::timestamptz, $5, 1)
       ON CONFLICT (subject_kind, subject_id, operation, window_start)
       DO UPDATE SET count = abuse_limit_counters.count + 1, updated_at = now()
       WHERE abuse_limit_counters.count < $6
       RETURNING count`,
      [
        input.subjectKind,
        input.subjectId,
        input.operation,
        input.windowStart,
        input.windowSeconds,
        input.limit,
      ],
    );
    return rows[0]
      ? { count: rows[0].count, allowed: true }
      : { count: input.limit, allowed: false };
  }
}
