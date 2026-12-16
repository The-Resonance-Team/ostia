import { createHash, randomUUID } from 'node:crypto';
import { AuditLog } from '../audit/audit-log';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asIsoOrNull, asJson } from '../database-values';
import type { AuditActor } from '../identity/principal';

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'dead';

export type JobRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly kind: string;
  readonly idempotencyKey: string;
  readonly payload: Record<string, unknown>;
  readonly status: JobStatus;
  readonly actor: AuditActor;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly availableAt: string;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: string | null;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
};

export class JobIdempotencyConflictError extends Error {
  constructor(readonly idempotencyKey: string) {
    super(`Idempotency key ${idempotencyKey} was used for a different job payload`);
    this.name = 'JobIdempotencyConflictError';
  }
}

type JobRow = {
  id: string;
  workspace_id: string;
  kind: string;
  idempotency_key: string;
  payload: unknown;
  status: JobStatus;
  actor_kind: string;
  actor_id: string;
  attempts: number;
  max_attempts: number;
  available_at: unknown;
  lease_owner: string | null;
  lease_expires_at: unknown;
  last_error: string | null;
  created_at: unknown;
  updated_at: unknown;
  completed_at: unknown;
};

const COLUMNS = `id, workspace_id, kind, idempotency_key, payload, status, actor_kind,
  actor_id, attempts, max_attempts, available_at, lease_owner, lease_expires_at,
  last_error, created_at, updated_at, completed_at`;

function job(row: JobRow): JobRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    idempotencyKey: row.idempotency_key,
    payload: asJson<Record<string, unknown>>(row.payload),
    status: row.status,
    actor: { kind: row.actor_kind as AuditActor['kind'], id: row.actor_id },
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    availableAt: asIso(row.available_at),
    leaseOwner: row.lease_owner,
    leaseExpiresAt: asIsoOrNull(row.lease_expires_at),
    lastError: row.last_error,
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
    completedAt: asIsoOrNull(row.completed_at),
  };
}

function fingerprint(payload: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function assertKey(value: string): void {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200)
    throw new Error('Idempotency key must be between 8 and 200 characters');
}

/**
 * Durable background jobs on PostgreSQL.
 *
 * Enqueue is idempotent per Workspace, kind and key. A worker claims with
 * FOR UPDATE SKIP LOCKED over queued jobs or expired leases, and a completion
 * must match the lease owner and attempt number: a worker that lost its lease
 * cannot write a late result. Claims are per Workspace because the table is
 * under row-level security.
 */
export class JobQueue {
  constructor(
    private readonly db: SqlDatabase,
    private readonly audit: AuditLog,
  ) {}

  /** Queues a job once; a repeated key with the same payload returns it. */
  async enqueue(input: {
    workspaceId: string;
    kind: string;
    idempotencyKey: string;
    payload?: Record<string, unknown>;
    actor: AuditActor;
    maxAttempts?: number;
    availableAt?: string;
  }): Promise<{ job: JobRecord; created: boolean }> {
    assertKey(input.idempotencyKey);
    if (!/^[a-z][a-z0-9.-]{0,79}$/.test(input.kind))
      throw new Error('Job kind must be a lower-case dotted name');
    const payload = input.payload ?? {};
    const digest = fingerprint(payload);
    const maxAttempts = input.maxAttempts ?? 3;
    if (!Number.isSafeInteger(maxAttempts) || maxAttempts <= 0)
      throw new Error('maxAttempts must be a positive integer');
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const id = randomUUID();
      const inserted = await db.query<JobRow>(
        `INSERT INTO jobs
           (id, workspace_id, kind, idempotency_key, fingerprint, payload, actor_kind,
            actor_id, max_attempts, available_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, coalesce($10::timestamptz, now()))
         ON CONFLICT (workspace_id, kind, idempotency_key) DO NOTHING
         RETURNING ${COLUMNS}`,
        [
          id,
          input.workspaceId,
          input.kind,
          input.idempotencyKey,
          digest,
          payload,
          input.actor.kind,
          input.actor.id,
          maxAttempts,
          input.availableAt ?? null,
        ],
      );
      if (!inserted[0]) {
        const rows = await db.query<JobRow & { fingerprint: string }>(
          `SELECT ${COLUMNS}, fingerprint FROM jobs
            WHERE workspace_id = $1 AND kind = $2 AND idempotency_key = $3`,
          [input.workspaceId, input.kind, input.idempotencyKey],
        );
        const existing = rows[0]!;
        if (existing.fingerprint !== digest)
          throw new JobIdempotencyConflictError(input.idempotencyKey);
        return { job: job(existing), created: false };
      }
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `job.enqueue:${input.workspaceId}:${id}`,
        actor: input.actor,
        action: 'job.enqueue',
        subject: input.kind,
        metadata: { jobId: id, idempotencyKey: input.idempotencyKey },
      });
      return { job: job(inserted[0]), created: true };
    });
  }

  /**
   * Claims the next runnable job, optionally in one Workspace.
   *
   * A running job whose lease expired is reclaimable; a job at its attempt
   * limit is buried first so it cannot be reclaimed forever.
   */
  async claim(input: {
    worker: string;
    leaseSeconds?: number;
    workspaceId?: string;
  }): Promise<JobRecord | undefined> {
    const leaseSeconds = input.leaseSeconds ?? 30;
    const workspaces =
      input.workspaceId !== undefined
        ? [input.workspaceId]
        : (await this.db.query<{ id: string }>('SELECT id FROM workspaces ORDER BY id')).map(
            ({ id }) => id,
          );
    for (const workspaceId of workspaces) {
      const claimed = await this.db.withWorkspace(workspaceId, async (db) => {
        const buried = await db.query<{ id: string; kind: string; attempts: number }>(
          `UPDATE jobs
              SET status = 'dead', completed_at = now(), updated_at = now(),
                  lease_owner = NULL, lease_expires_at = NULL
            WHERE workspace_id = $1 AND status = 'running'
              AND lease_expires_at < now() AND attempts >= max_attempts
            RETURNING id, kind, attempts`,
          [workspaceId],
        );
        for (const row of buried) {
          await this.audit.append(db, {
            workspaceId,
            eventKey: `job.dead:${workspaceId}:${row.id}:${row.attempts}`,
            actor: { kind: 'system', id: 'job-lease-reaper' },
            action: 'job.dead',
            subject: row.kind,
            metadata: { jobId: row.id, attempt: row.attempts, reason: 'lease-expired-at-limit' },
          });
        }
        const rows = await db.query<JobRow>(
          `UPDATE jobs
              SET status = 'running',
                  lease_owner = $2,
                  lease_expires_at = now() + make_interval(secs => $3),
                  attempts = attempts + 1,
                  updated_at = now()
            WHERE id = (
              SELECT id FROM jobs
               WHERE workspace_id = $1
                 AND (status = 'queued' OR (status = 'running' AND lease_expires_at < now()))
                 AND available_at <= now()
                 AND attempts < max_attempts
               ORDER BY available_at, id
               LIMIT 1
               FOR UPDATE SKIP LOCKED
            )
            RETURNING ${COLUMNS}`,
          [workspaceId, input.worker, leaseSeconds],
        );
        return rows[0] ? job(rows[0]) : undefined;
      });
      if (claimed) return claimed;
    }
    return undefined;
  }

  /** Extends a live lease; false when the worker no longer owns it. */
  async heartbeat(input: {
    workspaceId: string;
    jobId: string;
    worker: string;
    attempt: number;
    leaseSeconds?: number;
  }): Promise<boolean> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<{ id: string }>(
        `UPDATE jobs
            SET lease_expires_at = now() + make_interval(secs => $4), updated_at = now()
          WHERE id = $1 AND lease_owner = $2 AND attempts = $3 AND status = 'running'
            AND workspace_id = $5
          RETURNING id`,
        [input.jobId, input.worker, input.attempt, input.leaseSeconds ?? 30, input.workspaceId],
      );
      return rows.length > 0;
    });
  }

  /** Fenced completion: only the current lease owner at the current attempt. */
  async complete(input: {
    workspaceId: string;
    jobId: string;
    worker: string;
    attempt: number;
    actor: AuditActor;
  }): Promise<boolean> {
    const workspaceId = input.workspaceId;
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<JobRow>(
        `UPDATE jobs
            SET status = 'succeeded', completed_at = now(), updated_at = now(),
                lease_owner = NULL, lease_expires_at = NULL
          WHERE id = $1 AND lease_owner = $2 AND attempts = $3 AND status = 'running'
            AND workspace_id = $4
          RETURNING ${COLUMNS}`,
        [input.jobId, input.worker, input.attempt, input.workspaceId],
      );
      if (!rows[0]) return false;
      await this.audit.append(db, {
        workspaceId,
        eventKey: `job.complete:${workspaceId}:${input.jobId}:${input.attempt}`,
        actor: input.actor,
        action: 'job.succeeded',
        subject: rows[0].kind,
        metadata: { jobId: input.jobId, attempt: input.attempt },
      });
      return true;
    });
  }

  /**
   * Records a failed attempt: retry with a delay, or bury it at the limit.
   * Returns 'fenced' when another worker owns the job now.
   */
  async fail(input: {
    workspaceId: string;
    jobId: string;
    worker: string;
    attempt: number;
    error: string;
    retryDelaySeconds?: number;
    actor: AuditActor;
  }): Promise<'retry' | 'dead' | 'fenced'> {
    const workspaceId = input.workspaceId;
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<JobRow & { exhausted: boolean }>(
        `UPDATE jobs
            SET status = CASE WHEN attempts >= max_attempts THEN 'dead' ELSE 'queued' END,
                available_at = now() + make_interval(secs => $5),
                lease_owner = NULL,
                lease_expires_at = NULL,
                last_error = $4,
                completed_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END,
                updated_at = now()
          WHERE id = $1 AND lease_owner = $2 AND attempts = $3 AND status = 'running'
            AND workspace_id = $6
          RETURNING ${COLUMNS}, attempts >= max_attempts AS exhausted`,
        [
          input.jobId,
          input.worker,
          input.attempt,
          input.error.slice(0, 500),
          input.retryDelaySeconds ?? 5,
          input.workspaceId,
        ],
      );
      const row = rows[0];
      if (!row) return 'fenced';
      const outcome = row.exhausted ? 'dead' : 'retry';
      await this.audit.append(db, {
        workspaceId,
        eventKey: `job.${outcome}:${workspaceId}:${input.jobId}:${input.attempt}`,
        actor: input.actor,
        action: outcome === 'dead' ? 'job.dead' : 'job.retry',
        subject: row.kind,
        metadata: { jobId: input.jobId, attempt: input.attempt, error: input.error.slice(0, 200) },
      });
      return outcome;
    });
  }

  /**
   * Claims one effect of a job exactly once.
   *
   * The insert is the guard: a reclaimed job that already applied an effect
   * gets false and skips it, so a crash between effect and completion cannot
   * double-apply.
   */
  async claimEffect(
    db: Queryable,
    workspaceId: string,
    jobId: string,
    effectKey: string,
  ): Promise<boolean> {
    const rows = await db.query<{ effect_key: string }>(
      `INSERT INTO job_effects (job_id, effect_key)
       SELECT $1, $2
        WHERE EXISTS (SELECT 1 FROM jobs WHERE id = $1 AND workspace_id = $3)
       ON CONFLICT (job_id, effect_key) DO NOTHING
       RETURNING effect_key`,
      [jobId, effectKey, workspaceId],
    );
    return rows.length > 0;
  }

  async get(workspaceId: string, jobId: string): Promise<JobRecord | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<JobRow>(
        `SELECT ${COLUMNS} FROM jobs WHERE id = $1 AND workspace_id = $2`,
        [jobId, workspaceId],
      );
      return rows[0] ? job(rows[0]) : undefined;
    });
  }
}
