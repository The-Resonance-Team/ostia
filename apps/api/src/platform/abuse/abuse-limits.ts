import type { Queryable, SqlDatabase } from '../database';
import type { AuditActor } from '../identity/principal';

/**
 * Abuse limits: a small fixed-window budget per caller and per Workspace for
 * each operation.
 *
 * The numbers live in code, like the Provider quota policies (ADR 0013), so a
 * change is reviewed. They are deliberately generous for one beta user: they
 * stop a runaway client or a leaked key, not a normal session. The counters
 * are one row per subject, operation and window in abuse_limit_counters; the
 * guarded upsert is the allocator, so two concurrent requests can never both
 * take the last slot.
 */
export type AbuseLimit = { readonly limit: number; readonly windowSeconds: number };

export type AbuseOperation =
  | 'quota.admit'
  | 'access-key.issue'
  | 'credential.write'
  | 'mcp.call'
  | 'export.create'
  | 'deletion.request';

export type AbusePolicy = { readonly user: AbuseLimit; readonly workspace: AbuseLimit };

export const ABUSE_LIMITS: Record<AbuseOperation, AbusePolicy> = {
  'quota.admit': {
    user: { limit: 120, windowSeconds: 60 },
    workspace: { limit: 600, windowSeconds: 60 },
  },
  'access-key.issue': {
    user: { limit: 10, windowSeconds: 60 },
    workspace: { limit: 30, windowSeconds: 60 },
  },
  'credential.write': {
    user: { limit: 30, windowSeconds: 60 },
    workspace: { limit: 120, windowSeconds: 60 },
  },
  'mcp.call': {
    user: { limit: 120, windowSeconds: 60 },
    workspace: { limit: 600, windowSeconds: 60 },
  },
  'export.create': {
    user: { limit: 3, windowSeconds: 3600 },
    workspace: { limit: 10, windowSeconds: 3600 },
  },
  'deletion.request': {
    user: { limit: 3, windowSeconds: 86_400 },
    workspace: { limit: 3, windowSeconds: 86_400 },
  },
};

/** A documented table row, for the UI and the docs. */
export function abuseLimitTable(): Array<{
  operation: AbuseOperation;
  user: AbuseLimit;
  workspace: AbuseLimit;
}> {
  return (Object.keys(ABUSE_LIMITS) as AbuseOperation[]).map((operation) => ({
    operation,
    ...ABUSE_LIMITS[operation],
  }));
}

export type AbuseCounter = {
  readonly subjectId: string;
  readonly limit: number;
  readonly windowSeconds: number;
  readonly count: number;
  readonly windowStart: string;
  readonly allowed: boolean;
};

export type AbuseDecision = {
  readonly allowed: boolean;
  readonly operation: AbuseOperation;
  /** The dimension that refused the request, when one did. */
  readonly dimension?: 'user' | 'workspace';
  readonly retryAfterSeconds?: number;
  readonly user: AbuseCounter;
  readonly workspace: AbuseCounter;
};

type CounterRow = { count: number; window_start: unknown };

/**
 * The fixed-window allocator.
 *
 * Every check is one guarded upsert: the row is created at 1 or incremented
 * only while it is under the limit, so the database itself refuses the extra
 * request. The caller runs this inside the transaction that records the
 * admission, so an allowed request and its counter commit together.
 */
export class AbuseLimiter {
  constructor(private readonly limits: Record<AbuseOperation, AbusePolicy> = ABUSE_LIMITS) {}

  /** Checks both dimensions inside an existing Workspace transaction. */
  async check(
    db: Queryable,
    input: {
      workspaceId: string;
      operation: AbuseOperation;
      actor: AuditActor;
      now?: number;
    },
  ): Promise<AbuseDecision> {
    const policy = this.limits[input.operation];
    const now = input.now ?? Date.now();
    // A background job has no caller to limit; it is the system itself.
    if (input.actor.kind === 'system') {
      const bypass: AbuseCounter = {
        subjectId: 'system',
        limit: policy.user.limit,
        windowSeconds: policy.user.windowSeconds,
        count: 0,
        windowStart: new Date(now).toISOString(),
        allowed: true,
      };
      return { allowed: true, operation: input.operation, user: bypass, workspace: bypass };
    }
    const user = await this.take(db, {
      workspaceId: input.workspaceId,
      subjectKind: 'user',
      subjectId: input.actor.id,
      operation: input.operation,
      limit: policy.user,
      now,
    });
    if (!user.allowed) {
      return {
        allowed: false,
        operation: input.operation,
        dimension: 'user',
        retryAfterSeconds: user.retryAfterSeconds,
        user: user.counter,
        workspace: await this.peek(
          db,
          input.workspaceId,
          'workspace',
          input.workspaceId,
          input.operation,
          policy.workspace,
          now,
        ),
      };
    }
    const workspace = await this.take(db, {
      workspaceId: input.workspaceId,
      subjectKind: 'workspace',
      subjectId: input.workspaceId,
      operation: input.operation,
      limit: policy.workspace,
      now,
    });
    if (!workspace.allowed) {
      return {
        allowed: false,
        operation: input.operation,
        dimension: 'workspace',
        retryAfterSeconds: workspace.retryAfterSeconds,
        user: user.counter,
        workspace: workspace.counter,
      };
    }
    return {
      allowed: true,
      operation: input.operation,
      user: user.counter,
      workspace: workspace.counter,
    };
  }

  /** Convenience for a controller: runs the check in its own Workspace transaction. */
  async enforce(
    db: SqlDatabase,
    input: {
      workspaceId: string;
      operation: AbuseOperation;
      actor: AuditActor;
      now?: number;
    },
  ): Promise<AbuseDecision> {
    return await db.withWorkspace(input.workspaceId, (tenant) => this.check(tenant, input));
  }

  private async take(
    db: Queryable,
    input: {
      workspaceId: string;
      subjectKind: 'user' | 'workspace';
      subjectId: string;
      operation: AbuseOperation;
      limit: AbuseLimit;
      now: number;
    },
  ): Promise<{ allowed: boolean; retryAfterSeconds?: number; counter: AbuseCounter }> {
    const windowStart = new Date(
      Math.floor(input.now / (input.limit.windowSeconds * 1000)) * input.limit.windowSeconds * 1000,
    ).toISOString();
    const rows = await db.query<{ count: number }>(
      `INSERT INTO abuse_limit_counters
         (workspace_id, subject_kind, subject_id, operation, window_start, window_seconds, count)
       VALUES ($1, $2, $3, $4, $5, $6, 1)
       ON CONFLICT (workspace_id, subject_kind, subject_id, operation, window_start)
       DO UPDATE SET count = abuse_limit_counters.count + 1, updated_at = now()
       WHERE abuse_limit_counters.count < $7
       RETURNING count`,
      [
        input.workspaceId,
        input.subjectKind,
        input.subjectId,
        input.operation,
        windowStart,
        input.limit.windowSeconds,
        input.limit.limit,
      ],
    );
    if (rows[0]) {
      return {
        allowed: true,
        counter: {
          subjectId: input.subjectId,
          limit: input.limit.limit,
          windowSeconds: input.limit.windowSeconds,
          count: Number(rows[0].count),
          windowStart,
          allowed: true,
        },
      };
    }
    const counter = await this.peek(
      db,
      input.workspaceId,
      input.subjectKind,
      input.subjectId,
      input.operation,
      input.limit,
      input.now,
    );
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((Date.parse(windowStart) + input.limit.windowSeconds * 1000 - input.now) / 1000),
    );
    return { allowed: false, retryAfterSeconds, counter };
  }

  private async peek(
    db: Queryable,
    workspaceId: string,
    subjectKind: 'user' | 'workspace',
    subjectId: string,
    operation: AbuseOperation,
    limit: AbuseLimit,
    now: number,
  ): Promise<AbuseCounter> {
    const windowStart = new Date(
      Math.floor(now / (limit.windowSeconds * 1000)) * limit.windowSeconds * 1000,
    ).toISOString();
    const rows = await db.query<CounterRow>(
      `SELECT count, window_start FROM abuse_limit_counters
        WHERE workspace_id = $1 AND subject_kind = $2 AND subject_id = $3
          AND operation = $4 AND window_start = $5`,
      [workspaceId, subjectKind, subjectId, operation, windowStart],
    );
    return {
      subjectId,
      limit: limit.limit,
      windowSeconds: limit.windowSeconds,
      count: rows[0] ? Number(rows[0].count) : 0,
      windowStart,
      allowed: (rows[0] ? Number(rows[0].count) : 0) < limit.limit,
    };
  }
}
