import type { SqlDatabase } from '../database';
import type { AuditActor } from '../identity/principal';
import { JobQueue, type JobRecord } from './job-queue';

/** What a handler may do: its job, the Workspace database, and the queue. */
export type JobContext = {
  readonly job: JobRecord;
  readonly actor: AuditActor;
  readonly db: SqlDatabase;
  readonly queue: JobQueue;
};

export type JobHandler = (context: JobContext) => Promise<void>;

/**
 * Thrown by a handler to simulate a process death: the runner records nothing
 * and the lease is left to expire, exactly like a crashed worker.
 */
export class JobCrash extends Error {
  constructor(message = 'worker crashed') {
    super(message);
    this.name = 'JobCrash';
  }
}

export type RunOutcome =
  | { readonly status: 'idle' }
  | {
      readonly status: 'succeeded' | 'retried' | 'dead' | 'fenced' | 'crashed';
      readonly jobId: string;
      readonly kind: string;
      readonly attempt: number;
    };

/**
 * Claims and runs one job per call.
 *
 * The handler owns its effects; completion is fenced on the lease it was
 * claimed with. A handler that throws is retried or buried by the queue, and a
 * simulated crash leaves the claim to be reclaimed after expiry.
 */
export class JobRunner {
  constructor(
    private readonly queue: JobQueue,
    private readonly db: SqlDatabase,
    private readonly handlers: Readonly<Record<string, JobHandler>>,
    private readonly options: { leaseSeconds?: number; retryDelaySeconds?: number } = {},
  ) {}

  async runOnce(worker: string, workspaceId?: string): Promise<RunOutcome> {
    const job = await this.queue.claim({
      worker,
      leaseSeconds: this.options.leaseSeconds ?? 30,
      workspaceId,
    });
    if (!job) return { status: 'idle' };
    const base = { jobId: job.id, kind: job.kind, attempt: job.attempts };
    const handler = this.handlers[job.kind];
    if (!handler) {
      const outcome = await this.queue.fail({
        workspaceId: job.workspaceId,
        jobId: job.id,
        worker,
        attempt: job.attempts,
        error: `No handler registered for ${job.kind}`,
        actor: job.actor,
      });
      return {
        status: outcome === 'retry' ? 'retried' : outcome === 'dead' ? 'dead' : 'fenced',
        ...base,
      };
    }
    try {
      await handler({ job, actor: job.actor, db: this.db, queue: this.queue });
    } catch (error) {
      if (error instanceof JobCrash) return { status: 'crashed', ...base };
      const outcome = await this.queue.fail({
        workspaceId: job.workspaceId,
        jobId: job.id,
        worker,
        attempt: job.attempts,
        error: error instanceof Error ? error.message : String(error),
        retryDelaySeconds: this.options.retryDelaySeconds,
        actor: job.actor,
      });
      return {
        status: outcome === 'retry' ? 'retried' : outcome === 'dead' ? 'dead' : 'fenced',
        ...base,
      };
    }
    const completed = await this.queue.complete({
      workspaceId: job.workspaceId,
      jobId: job.id,
      worker,
      attempt: job.attempts,
      actor: job.actor,
    });
    return { status: completed ? 'succeeded' : 'fenced', ...base };
  }

  /** Runs until the queue has nothing claimable, bounded by `limit`. */
  async drain(worker: string, limit = 100, workspaceId?: string): Promise<RunOutcome[]> {
    const outcomes: RunOutcome[] = [];
    for (let index = 0; index < limit; index++) {
      const outcome = await this.runOnce(worker, workspaceId);
      outcomes.push(outcome);
      if (outcome.status === 'idle') return outcomes;
    }
    return outcomes;
  }
}
