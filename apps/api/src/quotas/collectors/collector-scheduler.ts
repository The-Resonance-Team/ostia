import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { SqlDatabase } from '../../platform/database';
import { acquireWriterLockFrom, type WriterLock } from '../../platform/jobs/writer-lock';
import type { WorkspaceCollector } from './workspace-collector';

/** How often the writer measures every Workspace. */
export const COLLECT_INTERVAL_MS = 600_000;

/** What one tick did. */
export type CollectorTick =
  /** Another process holds the writer lock; this one only waits for its turn. */
  | { readonly status: 'standby' }
  /** A previous tick is still running; this one does nothing. */
  | { readonly status: 'busy' }
  | {
      readonly status: 'collected';
      readonly workspaces: number;
      readonly failedWorkspaces: number;
    };

/**
 * The one background writer of Provider quota evidence.
 *
 * Exactly one process measures at a time: it takes the single-writer lock and
 * keeps it for as long as it runs, and every other process stays on standby
 * and tries again on its next tick, which is how a crashed writer is replaced
 * without anyone intervening. A tick never starts while the previous one is
 * still running, and one Workspace failing never stops the next.
 */
export class CollectorScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CollectorScheduler.name);
  private timer?: ReturnType<typeof setInterval>;
  private lock: WriterLock | null = null;
  private running = false;
  private stopping = false;
  private current?: Promise<unknown>;

  constructor(
    private readonly db: SqlDatabase,
    private readonly collector: WorkspaceCollector,
    private readonly options: { readonly enabled: boolean; readonly intervalMs?: number },
  ) {}

  onModuleInit(): void {
    if (!this.options.enabled) return;
    this.timer = setInterval(() => this.safeTick(), this.options.intervalMs ?? COLLECT_INTERVAL_MS);
    this.timer.unref();
    // A restart must not leave the Analytics page without a fresh measurement
    // for a whole interval.
    this.safeTick();
  }

  /** Stops after the Workspace being measured, then hands the writer lock back. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    this.timer = undefined;
    await this.current?.catch(() => undefined);
    await this.lock?.release();
    this.lock = null;
  }

  private safeTick(): void {
    this.current = this.tick().catch(() =>
      this.logger.warn('The quota collector could not complete a tick'),
    );
  }

  /** One pass: become (or stay) the writer, then measure every live Workspace. */
  async tick(): Promise<CollectorTick> {
    if (this.running || this.stopping) return { status: 'busy' };
    this.running = true;
    try {
      if (this.lock && !(await this.lock.holds())) {
        // The session ended and the server freed the lock: someone else may
        // already hold it now, so go back to asking for it.
        await this.lock.release();
        this.lock = null;
      }
      this.lock ??= await acquireWriterLockFrom(this.db.raw());
      if (!this.lock) return { status: 'standby' };

      const workspaces = await this.db.query<{ id: string }>(
        'SELECT id FROM workspaces WHERE deleted_at IS NULL ORDER BY id',
      );
      let failedWorkspaces = 0;
      for (const { id } of workspaces) {
        if (this.stopping) break;
        try {
          await this.collector.collect(id);
        } catch {
          failedWorkspaces += 1;
          // The workspace id is an opaque UUID; nothing else is logged.
          this.logger.warn(`The quota collector failed for workspace ${id}`);
        }
      }
      return { status: 'collected', workspaces: workspaces.length, failedWorkspaces };
    } finally {
      this.running = false;
    }
  }
}
